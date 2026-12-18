'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { getLocalClient } from '@/lib/data/local/client'
import { wipeLocalArchive } from './rolling-backups'

/** This control never uses the active server data transport. */
export function LocalArchiveWipeDialog({
  open, onOpenChange, onSuccess,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess?: () => void | Promise<void>
}) {
  const [includeRecovery, setIncludeRecovery] = useState(false)
  const [busy, setBusy] = useState(false)

  function close(value: boolean) {
    if (busy) return
    if (!value) setIncludeRecovery(false)
    onOpenChange(value)
  }

  async function clear() {
    if (busy) return
    setBusy(true)
    try {
      await wipeLocalArchive(includeRecovery, () => getLocalClient().wipe())
    } catch {
      toast.error('The wipe did not finish. Check which device data and restore points remain before retrying.')
      setBusy(false)
      return
    }
    toast.success(includeRecovery
      ? 'Device archive and local restore points cleared'
      : 'Device archive cleared; local restore points kept')
    setIncludeRecovery(false)
    setBusy(false)
    onOpenChange(false)
    await onSuccess?.()
  }

  return (
    <AlertDialog open={open} onOpenChange={close}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Clear the archive on this device?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes device chats, archive settings, and local attachments.
            Local restore points are kept by default and can still contain chat
            text, but they do not contain attachment files. Server data, cloud
            backups, and exported files are untouched. This is not a secure erase.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={includeRecovery}
            onChange={(event) => setIncludeRecovery(event.currentTarget.checked)}
            disabled={busy}
          />
          Also delete all local restore points
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={busy} onClick={() => void clear()}>
            {busy ? 'Clearing…' : includeRecovery ? 'Clear archive and restore points' : 'Clear device archive'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
