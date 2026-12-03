'use client'

/**
 * Community & Support (v1.12).
 *
 * A single, local-only screen for reaching the maintainer and the community.
 * No accounts, telemetry or embedded social widgets — every action opens an
 * ordinary link or the platform share sheet.
 */

import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  ChevronRight,
  Code2,
  ExternalLink,
  Github,
  Heart,
  MessageCircle,
  Send,
  Share2,
  Sparkles,
  Star,
  Bug,
  Mail,
  Users,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { APP_VERSION, RELEASES_URL } from '@/lib/version'

const REPO_URL = 'https://github.com/Avithegod2010/WA-archiver'
const ISSUES_URL = `${REPO_URL}/issues`
const BUG_URL = `${REPO_URL}/issues/new/choose`
const FEATURE_URL =
  `${REPO_URL}/issues/new?labels=enhancement&title=Feature%20request&body=` +
  encodeURIComponent('What would you like to see?\n\nWhy would it help?')
const CONTACT_URL = 'https://github.com/Avithegod2010'
const TELEGRAM_URL = 'https://t.me/avithegod_github'
const PROJECTS_URL = 'https://github.com/Avithegod2010?tab=repositories'

export function CommunitySupportDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const [sharing, setSharing] = useState(false)

  const share = async () => {
    setSharing(true)
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: 'WA Archiver',
          text: 'Open and explore exported WhatsApp chats, privately on your device.',
          url: REPO_URL,
        })
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(REPO_URL)
        toast.success('Project link copied')
      } else {
        toast.error('Sharing is not available in this browser')
      }
    } catch {
      // A cancelled share sheet is not an error.
    } finally {
      setSharing(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[86vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            Community &amp; Support
          </DialogTitle>
          <DialogDescription>
            Questions, ideas and ways to help — everything stays your choice.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          <section className="rounded-2xl bg-gradient-to-br from-(--wa-accent)/18 to-(--wa-accent)/5 p-4">
            <div className="flex items-center gap-2 text-(--wa-accent-strong) dark:text-(--wa-accent)">
              <Users className="h-5 w-5" aria-hidden />
              <span className="text-[11px] font-bold tracking-wide uppercase">
                Community
              </span>
            </div>
            <h3 className="mt-2 text-[19px] leading-tight font-bold text-(--wa-text)">
              Let&apos;s build WA Archiver together.
            </h3>
            <p className="mt-1.5 text-[13px] leading-snug text-(--wa-text-2)">
              Share ideas, report problems and help improve WA Archiver for
              everyone.
            </p>
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 flex min-h-11 items-center justify-center gap-2 rounded-xl bg-(--wa-accent) px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-(--wa-accent) focus-visible:ring-offset-2"
            >
              <Send className="h-4 w-4" aria-hidden />
              Join our Telegram community
              <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden />
            </a>
          </section>

          <section className="flex flex-col gap-1.5">
            <h4 className="px-1 text-[11px] font-bold tracking-wide text-(--wa-text-2) uppercase">
              Feedback &amp; development
            </h4>
            <SupportRow
              icon={<Bug />}
              title="Report a bug"
              subtitle="Create an issue on GitHub"
              href={BUG_URL}
            />
            <SupportRow
              icon={<Sparkles />}
              title="Suggest a feature"
              subtitle="Tell us what you'd like to see"
              href={FEATURE_URL}
            />
            <SupportRow
              icon={<Mail />}
              title="Contact developer"
              subtitle="Reach the maintainer on GitHub"
              href={CONTACT_URL}
            />
            <SupportRow
              icon={<MessageCircle />}
              title="Community discussions"
              subtitle="Ask questions and share ideas"
              href={TELEGRAM_URL}
            />
          </section>

          <section className="flex flex-col gap-1.5">
            <h4 className="px-1 text-[11px] font-bold tracking-wide text-(--wa-text-2) uppercase">
              Support the project
            </h4>
            <SupportRow
              icon={<Star />}
              title="Star on GitHub"
              subtitle="Support open-source development"
              href={REPO_URL}
            />
            <SupportRow
              icon={<Code2 />}
              title="View source code"
              subtitle="Explore and contribute"
              href={REPO_URL}
            />
            <SupportRow
              icon={<Github />}
              title="More projects"
              subtitle="Discover other applications"
              href={PROJECTS_URL}
            />
            <SupportRow
              icon={<Share2 />}
              title="Share WA Archiver"
              subtitle="Recommend it to a friend"
              onClick={() => void share()}
              busy={sharing}
            />
            <SupportRow
              icon={<Heart />}
              title="Release notes"
              subtitle={`See what changed in v${APP_VERSION}`}
              href={RELEASES_URL}
            />
          </section>

          <p className="flex items-center justify-center gap-1.5 pb-1 text-[11px] text-(--wa-text-2)">
            <Heart className="h-3.5 w-3.5 text-(--wa-accent)" aria-hidden />
            Free · Open Source · Community Driven
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function SupportRow({
  icon,
  title,
  subtitle,
  href,
  onClick,
  busy,
}: {
  icon: ReactNode
  title: string
  subtitle: string
  href?: string
  onClick?: () => void
  busy?: boolean
}) {
  const className =
    'flex min-h-14 w-full items-center gap-3 rounded-xl border border-black/[0.06] bg-(--wa-panel-2) px-3 py-2 text-start transition-colors hover:bg-(--wa-row-hover) focus-visible:ring-2 focus-visible:ring-(--wa-accent) dark:border-white/10'
  const inner = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/[0.05] text-(--wa-accent) dark:bg-white/[0.07]">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-(--wa-text)">
          {title}
        </span>
        <span className="block truncate text-[11.5px] text-(--wa-text-2)">
          {subtitle}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-(--wa-text-2)" aria-hidden />
    </>
  )
  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {inner}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} disabled={busy} className={className}>
      {inner}
    </button>
  )
}
