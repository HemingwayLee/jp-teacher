import { Box, ButtonBase, Typography } from '@mui/material'
import CloudUploadIcon from '@mui/icons-material/CloudUpload'

/** Empty state. Dropping and pasting are handled by the page, anywhere on it. */
export default function ImageUploadArea({ dragging, onBrowse }) {
  return (
    <Box sx={{ maxWidth: 760, mx: 'auto', mt: { xs: 2, md: 6 }, textAlign: 'center' }}>
      <ButtonBase
        onClick={onBrowse}
        focusRipple
        sx={{
          display: 'block',
          width: '100%',
          px: 3,
          py: 7,
          border: '2px dashed',
          borderColor: 'primary.main',
          borderRadius: 3,
          bgcolor: dragging ? 'action.selected' : 'background.paper',
          '&:hover': { bgcolor: 'action.hover' },
          '&.Mui-focusVisible': { outline: '3px solid', outlineColor: 'primary.light' },
        }}
      >
        <CloudUploadIcon sx={{ fontSize: 56, color: 'primary.main', mb: 1 }} />
        <Typography variant="h6" component="span" display="block">
          Choose an image with Japanese text
        </Typography>
        <Typography variant="body2" component="span" display="block" color="text.secondary">
          You can also drop one here, or paste a screenshot (⌘V / Ctrl+V)
        </Typography>
      </ButtonBase>
    </Box>
  )
}
