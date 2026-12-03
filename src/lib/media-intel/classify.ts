/**
 * v1.13 — unified attachment classification.
 *
 * Pure and dependency-free so it can be used by the Media Hub, search and the
 * local index. Extends (does not replace) src/lib/media-kinds.ts.
 */

export type MediaCategory =
  | 'photos'
  | 'videos'
  | 'voice'
  | 'audio'
  | 'documents'
  | 'links'
  | 'locations'
  | 'contacts'
  | 'gifs'
  | 'stickers'
  | 'other'

export interface ClassifiableMedia {
  type?: string | null
  mediaName?: string | null
  mediaPath?: string | null
  body?: string | null
}

const EXT = {
  gif: /\.(gif)$/i,
  sticker: /\.(webp)$/i,
  image: /\.(jpe?g|png|bmp|heic|heif|svg|avif|tiff?)$/i,
  video: /\.(mp4|m4v|3gp|mkv|mov|webm|avi)$/i,
  voice: /\.(opus|ogg|oga|m4a|wav|aac|amr|3ga|flac)$/i,
  audio: /\.(mp3|aiff?|midi?)$/i,
  document: /\.(pdf|docx?|pptx?|xlsx?|csv|tsv|txt|rtf|odt|ods|odp|epub|md)$/i,
  archive: /\.(zip|rar|7z|tar|gz|bz2|xz)$/i,
  contact: /\.(vcf|vcard)$/i,
  location: /\.(gpx|kml|geojson)$/i,
}

const URL_RE = /https?:\/\//i
const MAP_RE = /(maps\.app\.goo\.gl|maps\.google\.|google\.[a-z.]+\/maps|openstreetmap)/i

export function classifyAttachment(item: ClassifiableMedia): MediaCategory {
  const type = (item.type ?? '').toLowerCase()
  const name = item.mediaName ?? item.mediaPath ?? ''
  const body = item.body ?? ''

  if (type === 'sticker' || (EXT.sticker.test(name) && !EXT.gif.test(name))) return 'stickers'
  if (type === 'gif' || EXT.gif.test(name)) return 'gifs'
  if (type === 'location' || EXT.location.test(name) || MAP_RE.test(body)) return 'locations'
  if (type === 'contact' || EXT.contact.test(name)) return 'contacts'
  // Extension wins over a misleading type: WhatsApp labels some .webm videos
  // as images/audio exports.
  if (EXT.video.test(name)) return 'videos'
  if (type === 'image' || EXT.image.test(name)) return 'photos'
  if (type === 'video') return 'videos'
  if (type === 'audio' && !name) return 'voice'
  if (EXT.voice.test(name)) return 'voice'
  if (EXT.audio.test(name)) return 'audio'
  if (type === 'document' || EXT.document.test(name) || EXT.archive.test(name)) return 'documents'
  if (type === 'link' || URL_RE.test(body)) return 'links'
  if (!name && !body.trim()) return 'other'
  return 'other'
}

export const MEDIA_CATEGORIES: MediaCategory[] = [
  'photos', 'videos', 'voice', 'audio', 'documents', 'links',
  'locations', 'contacts', 'gifs', 'stickers', 'other',
]

export const CATEGORY_LABEL: Record<MediaCategory, string> = {
  photos: 'Photos',
  videos: 'Videos',
  voice: 'Voice notes',
  audio: 'Audio files',
  documents: 'Documents',
  links: 'Links',
  locations: 'Locations',
  contacts: 'Contacts',
  gifs: 'GIFs',
  stickers: 'Stickers',
  other: 'Other',
}

/** Message types that should be indexed as attachments even without a file. */
export const NON_FILE_CATEGORIES: ReadonlySet<MediaCategory> = new Set([
  'links', 'locations', 'contacts',
])
