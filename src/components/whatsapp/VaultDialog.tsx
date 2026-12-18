'use client'

/**
 * Private Vaults manager (v1.14). Logical partitions only — see VAULT_LIMITATIONS.
 */

import { useState } from 'react'
import { toast } from 'sonner'
import { Check, FolderLock, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  createVault,
  deleteVault,
  listVaults,
  loadVaultState,
  renameVault,
  setActiveVault,
  setVaultLockRequired,
  VAULT_LIMITATIONS,
} from '@/lib/vaults/store'
import { DEFAULT_VAULT_ID, type VaultKind } from '@/lib/vaults/types'
import { haptic } from '@/lib/haptics'

const KINDS: VaultKind[] = ['personal', 'family', 'school', 'work', 'custom']

export function VaultDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const [tick, setTick] = useState(0)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<VaultKind>('custom')
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')

  const state = loadVaultState()
  const vaults = listVaults()
  void tick

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto overscroll-contain">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <FolderLock className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            Private vaults
          </DialogTitle>
          <DialogDescription>{VAULT_LIMITATIONS}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          {vaults.map((v) => {
            const active = state.activeVaultId === v.id
            return (
              <div
                key={v.id}
                className={`flex flex-wrap items-center gap-2 rounded-lg border p-2.5 ${
                  active
                    ? 'border-(--wa-accent)/40 bg-(--wa-accent)/5'
                    : 'border-black/[0.07] dark:border-white/10'
                }`}
              >
                <div className="min-w-0 flex-1">
                  {editingId === v.id ? (
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      aria-label="Vault name"
                      className="h-8"
                    />
                  ) : (
                    <p className="truncate text-[13px] font-semibold">
                      {v.name}
                      {active && <Check className="ms-1 inline h-3.5 w-3.5 text-(--wa-accent)" aria-hidden />}
                    </p>
                  )}
                  <p className="text-[11px] text-(--wa-text-2)">
                    {v.kind} · {Object.keys(state.memberships).filter((k) => state.memberships[k] === v.id).length} assigned items
                  </p>
                </div>
                {!active && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-8"
                    onClick={() => {
                      if (setActiveVault(v.id)) {
                        haptic.vault()
                        setTick((n) => n + 1)
                      } else toast.error('Vault could not be activated')
                    }}
                  >
                    Switch
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-8"
                  onClick={() => {
                    if (editingId === v.id) {
                      if (renameVault(v.id, editName)) toast.success('Vault renamed')
                      setEditingId(null)
                    } else {
                      setEditingId(v.id)
                      setEditName(v.name)
                    }
                    setTick((n) => n + 1)
                  }}
                >
                  {editingId === v.id ? 'Save' : 'Rename'}
                </Button>
                {v.id !== DEFAULT_VAULT_ID && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-destructive"
                    aria-label={`Delete ${v.name}`}
                    onClick={() => setPendingDelete(v.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                )}
              </div>
            )
          })}

          <p className="text-[12px] leading-snug text-(--wa-text-2)">
            Named vaults organize chats. Neither a vault nor the app PIN encrypts
            the chat database. Android app storage protection is separate from
            passphrase encryption for exported messages backups. Android system
            backups do not include the archive: keep your original exports and
            media before uninstalling or clearing app storage.
          </p>
          <div className="flex flex-wrap items-end gap-2 rounded-lg bg-black/[0.03] p-3 dark:bg-white/[0.04]">
            <label className="min-w-0 flex-1 text-[11.5px] text-(--wa-text-2)">
              New vault name
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. University"
                aria-label="New vault name"
                className="mt-1 h-8.5"
              />
            </label>
            <label className="text-[11.5px] text-(--wa-text-2)">
              Type
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as VaultKind)}
                className="mt-1 h-8.5 rounded-md border border-black/10 bg-white/60 px-2 text-[12px] dark:border-white/10 dark:bg-white/5"
              >
                {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <Button
              size="sm"
              className="min-h-8.5"
              onClick={() => {
                if (!name.trim()) return
                const created = createVault(name, kind)
                if (created) {
                  setName('')
                  haptic.success()
                  toast.success('Vault created')
                } else toast.error('Could not create the vault')
                setTick((n) => n + 1)
              }}
            >
              <Plus className="me-1 h-3.5 w-3.5" aria-hidden />
              Create
            </Button>
          </div>

          <div className="rounded-lg border border-black/[0.06] p-2.5 text-[11.5px] leading-snug text-(--wa-text-2) dark:border-white/10">
            Vault membership is metadata only. It does not move, encrypt or hide
            source files, and cross-vault leakage through search, analytics or
            exports is still possible. Do not rely on it as a security boundary.
          </div>

          {Object.entries(state.requireLock).length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-[11.5px] font-semibold">Lock preference (UI hint only)</p>
              {vaults.map((v) => (
                <label key={v.id} className="flex min-h-8 items-center gap-2 text-[12px]">
                  <input
                    type="checkbox"
                    checked={state.requireLock[v.id] === true}
                    onChange={(e) => {
                      setVaultLockRequired(v.id, e.target.checked)
                      setTick((n) => n + 1)
                    }}
                  />
                  Require lock for {v.name}
                </label>
              ))}
            </div>
          )}
        </div>
      </DialogContent>

      <AlertDialog open={pendingDelete !== null} onOpenChange={(v) => !v && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this vault?</AlertDialogTitle>
            <AlertDialogDescription>
              The vault label is removed and its memberships return to Personal.
              No chats, messages or attachment files are deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) deleteVault(pendingDelete)
                setPendingDelete(null)
                setTick((n) => n + 1)
                haptic.warning()
              }}
            >
              Delete vault label
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
