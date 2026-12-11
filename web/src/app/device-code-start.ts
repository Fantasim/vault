// Imported first of all by main.tsx, so it runs before any other module (the router reads the address as soon as it
// is created): a QR code's #device=… leaves the address bar and the history entry before anything else sees it.
import { captureDeviceCodeFromLocation, watchDeviceCodes } from './device-code'

captureDeviceCodeFromLocation()
watchDeviceCodes()
