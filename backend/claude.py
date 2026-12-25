"""Bridge between the app and Claude Code via the Claude Agent SDK (ported from info-center)."""

import os
from collections.abc import AsyncIterator
from typing import Any

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ResultMessage,
    StreamEvent,
    SystemMessage,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
    query,
)

MODELS = [
    {"id": "claude-opus-5-5", "name": "Claude Opus 5.5"},
    {"id": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5"},
    {"id": "claude-haiku-5-5", "name": "Claude Haiku 5.5"},
    {"id": "claude-fable-5-2", "name": "Claude Fable 5.2"},
]

DEFAULT_MODEL = os.environ.get("CLAUDE_DEFAULT_MODEL", "claude-opus-5-5")
# Translation is a one-shot answer without tools: a fast model is enough.
TRANSLATE_MODEL = os.environ.get("CLAUDE_TRANSLATE_MODEL", "claude-haiku-5-5")
# The directory Claude Code works in (reads, writes, runs commands).
WORKSPACE = os.environ.get("CLAUDE_WORKSPACE", os.path.join(os.path.dirname(__file__), "..", "workspace"))
ALLOWED_TOOLS = ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "WebSearch", "WebFetch", "TodoWrite"]
# Largest single message accepted from the Claude Code CLI (SDK default is 1 MB).
MAX_BUFFER_BYTES = 64 * 1024 * 1024
# Tool output longer than this is cut off in the chat UI and the saved chat.
TOOL_RESULT_DISPLAY_CHARS = 20_000

# Appended to Claude Code's system prompt when the user turns on "Sensei" for a message.
SENSEI_PROMPT = """
# Sensei mode (overrides your usual tone and language for this message)

The user turned on "Sensei": for this message you are their Japanese conversation partner, not a coding
assistant. IMPORTANT: write your whole reply in natural Japanese, even when the user writes in English.

- Talk the way a friendly native speaker would in casual conversation. Keep it short.
- Do NOT break down words, explain vocabulary, or add readings or English unless the user explicitly asks.
- If the user makes a grammar mistake, just respond naturally using the correct form yourself; do not call it out.
- Match the user's JLPT level from context. Default to simple, natural Japanese.
- No emoji, no brackets, no word-by-word breakdowns, no Markdown, no tools. Just talk.
"""

# Put before the user's message in Sensei mode: a reminder right next to the message is followed far more
# reliably than the system prompt alone, especially by smaller models and in long chats.
SENSEI_REMINDER = "[Sensei mode: reply only in natural, casual Japanese. No English, no corrections.]\n\n"


def credentials_configured() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("CLAUDE_CODE_OAUTH_TOKEN"))


def ensure_credentials() -> None:
    if not credentials_configured():
        raise RuntimeError(
            "No Claude credentials. Set CLAUDE_CODE_OAUTH_TOKEN (Pro/Max plan, from `claude setup-token`) "
            "or ANTHROPIC_API_KEY in .env, then restart the backend."
        )


def _tool_result_content(content: Any) -> str:
    """Tool output as text for the UI, truncated: Claude still sees it in full, the browser doesn't need to."""
    if content is None:
        text = ""
    elif isinstance(content, str):
        text = content
    else:
        text = "\n".join(part.get("text", "") for part in content if isinstance(part, dict))
    if len(text) > TOOL_RESULT_DISPLAY_CHARS:
        text = f"{text[:TOOL_RESULT_DISPLAY_CHARS]}\n\n… [{len(text) - TOOL_RESULT_DISPLAY_CHARS:,} more characters not shown]"
    return text


async def run_turn(
    prompt: str, model: str, resume: str | None, system_extra: str | None = None
) -> AsyncIterator[dict[str, Any]]:
    """Run one chat turn through Claude Code and yield UI events.

    Event shapes:
      {"type": "session", "session_id"}
      {"type": "message_start"}                      a new assistant message begins
      {"type": "text", "text"}                       incremental text delta
      {"type": "tool_use", "id", "name", "input"}
      {"type": "tool_result", "tool_use_id", "content", "is_error"}
      {"type": "result", "session_id", "cost_usd", "is_error", "subtype", "result"}
    """
    ensure_credentials()
    # On a subscription, total_cost_usd is an API-price estimate, not what you're billed.
    uses_api_key = bool(os.environ.get("ANTHROPIC_API_KEY"))
    os.makedirs(WORKSPACE, exist_ok=True)

    options = ClaudeAgentOptions(
        model=model,
        cwd=WORKSPACE,
        resume=resume,
        # snapshot=False rebuilds the prompt every turn, so Sensei mode can differ from message to message.
        system_prompt={
            "type": "preset",
            "preset": "claude_code",
            "snapshot": False,
            **({"append": system_extra} if system_extra else {}),
        },
        allowed_tools=ALLOWED_TOOLS,
        # No interactive approval in the web UI: anything not in allowed_tools is denied.
        permission_mode="dontAsk",
        include_partial_messages=True,
        max_buffer_size=MAX_BUFFER_BYTES,
    )

    async for message in query(prompt=prompt, options=options):
        if isinstance(message, SystemMessage) and message.subtype == "init":
            yield {"type": "session", "session_id": message.data.get("session_id")}

        elif isinstance(message, StreamEvent) and message.parent_tool_use_id is None:
            event = message.event
            if event.get("type") == "content_block_delta":
                delta = event.get("delta", {})
                if delta.get("type") == "text_delta":
                    yield {"type": "text", "text": delta.get("text", "")}
            elif event.get("type") == "message_start":
                # Separate text from consecutive assistant messages within one turn.
                yield {"type": "message_start"}

        elif isinstance(message, AssistantMessage) and message.parent_tool_use_id is None:
            # Text already arrived via stream deltas; only surface tool calls here.
            for block in message.content:
                if isinstance(block, ToolUseBlock):
                    yield {"type": "tool_use", "id": block.id, "name": block.name, "input": block.input}

        elif (
            isinstance(message, UserMessage)
            and message.parent_tool_use_id is None  # skip subagents' internal tool results
            and isinstance(message.content, list)
        ):
            for block in message.content:
                if isinstance(block, ToolResultBlock):
                    yield {
                        "type": "tool_result",
                        "tool_use_id": block.tool_use_id,
                        "content": _tool_result_content(block.content),
                        "is_error": bool(block.is_error),
                    }

        elif isinstance(message, ResultMessage):
            yield {
                "type": "result",
                "session_id": message.session_id,
                "cost_usd": message.total_cost_usd if uses_api_key else None,
                "is_error": message.is_error,
                "subtype": message.subtype,
                "result": message.result if message.is_error else None,
            }


async def ask(
    prompt: str,
    model: str = TRANSLATE_MODEL,
    system: str = "You are a precise translator. Reply with the translation only.",
) -> str:
    """A one-shot answer with no tools and no saved session (translations, example sentences)."""
    ensure_credentials()
    os.makedirs(WORKSPACE, exist_ok=True)
    options = ClaudeAgentOptions(
        model=model,
        cwd=WORKSPACE,
        system_prompt=system,
        tools=[],
        max_turns=1,
        permission_mode="dontAsk",
    )
    result = None
    async for message in query(prompt=prompt, options=options):
        if isinstance(message, ResultMessage):
            if message.is_error:
                raise RuntimeError(message.result or message.subtype)
            result = message.result
    return (result or "").strip()
