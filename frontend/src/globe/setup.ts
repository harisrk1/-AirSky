import { ColorManagement } from 'three'

// Colours in this page are written as sRGB hex and blended as is, so the screen shows exactly
// the palette. Must run before any module creates a Color, hence its own first import.
ColorManagement.enabled = false
