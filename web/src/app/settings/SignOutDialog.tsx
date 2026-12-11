import { LogOut } from 'lucide-react'
import { useState } from 'react'
import { Button, Dialog } from '@/components/ui'
import { signOut } from '@/app/auth/actions'
import { SETTINGS_DIALOG } from './options'

/** "Sign out of this device?": asks first, because the password is needed to come back. */
export function SignOutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [working, setWorking] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Sign out of this device?"
      fixed
      className={SETTINGS_DIALOG}
      actions={
        <>
          <Button variant="quiet" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            loading={working}
            onClick={() => {
              setWorking(true)
              void signOut().finally(() => setWorking(false))
            }}
          >
            Sign out
          </Button>
        </>
      }
    >
      <span aria-hidden="true" className="v-chip size-14 rounded-icon">
        <LogOut size={24} />
      </span>
      <p>You'll need your password to come back.</p>
    </Dialog>
  )
}
