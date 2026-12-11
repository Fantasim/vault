/**
 * Vault Obsidian primitives (docs/mockup/obsidian). Everything a screen needs comes from here; the look lives in
 * styles/components.css (class prefix v-) and the tokens in styles/tokens.css, so a primitive is a thin typed wrapper.
 *
 *  surfaces    Glass (resting | float), Card / CardHead / CardBody / CardFoot, ScrollArea (fixed size, fades at its edges)
 *  actions     Button (primary | glass | quiet | danger | warn | link; md sm lg inline; render, loading, tip),
 *              IconButton (glass | quiet | active | gold | danger | primary; md | phone; always aria-label + tooltip),
 *              Menu, Tip (name of an action), HoverTip (details on hover, focus, tap), Help (the (i) popover)
 *  forms       Field, Input, TextField, PasswordField (key + eye), StrengthMeter (5 segments), Checkbox, Switch,
 *              Segmented, RadioCards
 *  overlays    Dialog (fixed, size; bottom sheet on a phone), Sheet, Banner (neutral | gold | warn | danger), Toaster + toast
 *  data        Ring (one percentage, the amount in a tooltip; progress or data colours), StackBar (one pill, parts 1..5),
 *              Bars (single series), Progress, SpaceMeter, Fact (icon chip + value), Chip (pill of words)
 *  trust       Sealed (badge | icon | line), TrustDiagram (device, lock, server)
 *  content     Message (icon, title, one sentence, one action), EmptyState, KindIcon (one icon per file kind), FileTile,
 *              FileBadge, Avatar, Skeleton, Breadcrumb, SettingGroup / SettingRow, Spinner (a neutral ring)
 *  helpers     cn (class merge that knows the theme names), buttonStyles
 * Old names still accepted for the screens not yet restyled are marked LEGACY in their file.
 */
export { cn } from './cn'
export { Button, IconButton, buttonStyles, type ButtonProps, type IconButtonProps } from './button'
export { Spinner } from './spinner'
export { Field, Input, TextField, type InputProps, type TextFieldProps } from './field'
export { PasswordField, type PasswordFieldProps } from './password-field'
export { StrengthMeter, STRENGTH_LABELS, type StrengthLevel, type StrengthResult } from './strength-meter'
export { Checkbox, Switch, RadioCards, Segmented, type ChoiceOption } from './choices'
export { Dialog, Sheet, type DialogProps } from './dialog'
export { Menu, type MenuEntry } from './menu'
export { Tip, HoverTip, TooltipProvider } from './tooltip'
export { Banner, Toaster, toast, SpaceMeter, ProgressBar, type BannerTone } from './feedback'
export { Progress, type ProgressTone } from './progress'
export { Glass, Card, CardHead, CardBody, CardFoot, type GlassProps } from './glass'
export { ScrollArea } from './scroll-area'
export { Ring, type RingPart } from './ring'
export { StackBar, Bars, type StackPart } from './charts'
export { Sealed, TrustDiagram, Fact } from './trust'
export { Message } from './message'
export { Avatar, Skeleton, EmptyState, Chip, MemberChip, InviteChip, FileBadge, Breadcrumb, type Crumb, type ChipTone } from './misc'
export { FileTile } from './file-tile'
export { KindIcon, KIND_ICON, strokeFor } from './kind-icon'
export { KINDS, KIND_LABEL, kindForExt, extOf, type Kind } from './kinds'
export { Help } from './help'
export { SettingGroup, SettingRow } from './setting'
