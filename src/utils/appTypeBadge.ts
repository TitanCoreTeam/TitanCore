// File: src/utils/appTypeBadge.ts
// Purpose: Shared classifier for Steam item type badges (Base Game, DLC, Music/OST, Software, Demo)
//          used by SearchResult top-left chips and LibraryView's optional type filter.
import { t } from '../i18n'

export type NonGameBadgeKind = 'dlc' | 'music' | 'software' | 'demo'
export type CardTypeBadgeKind = 'game' | NonGameBadgeKind

export interface NonGameBadge {
  kind: NonGameBadgeKind
  label: string
}

export interface CardTypeBadge {
  kind: CardTypeBadgeKind
  label: string
}

const MUSIC_RE = /\b(?:soundtrack|ost|original soundtrack)\b|原声(?:带|音乐|大碟|专辑)?|音樂原聲/i
const DLC_RE = /\b(?:dlc|season pass|expansion pack|cosmetic pack|character pack|fighter pass|deluxe upgrade|upgrade pack)\b|扩展包|擴展包|季票|追加内容|追加內容|外观包|外觀包|角色包|服饰包|服飾包|服装包|服裝包|豪华版升级|豪華版升級/i
const DEMO_RE = /\b(?:demo|playtest|prologue)\b|试玩版?|試玩版?|体验版|體驗版/i

/**
 * Resolve a prominent badge for non-base-game entries.
 * Priority 1: authoritative app_type field (titan_super_alias_v2 numeric codes or Steam string types).
 * Priority 2: conservative title regex fallback when backend does not yet provide app_type.
 */
export function resolveNonGameBadge(input: {
  type?: string
  appType?: string | number | null
  title?: string
}): NonGameBadge | null {
  const itemType = String(input.type || '').toLowerCase()
  if (itemType === 'collection' || itemType === 'notice' || itemType === 'announcement' || itemType === 'wallpaper' || itemType === 'patch' || itemType === 'sharegame') {
    return null
  }
  if (itemType === 'tool') {
    return { kind: 'software', label: t('card.badgeSoftware') }
  }

  const rawAppType = input.appType
  if (rawAppType !== undefined && rawAppType !== null && rawAppType !== '') {
    const normalized = String(rawAppType).trim().toLowerCase()
    if (normalized === '1' || normalized === 'dlc') {
      return { kind: 'dlc', label: t('card.badgeDlc') }
    }
    if (normalized === '2' || normalized === 'music' || normalized === 'soundtrack') {
      return { kind: 'music', label: t('card.badgeMusic') }
    }
    if (normalized === '3' || normalized === 'application' || normalized === 'software' || normalized === 'tool' || normalized === 'video') {
      return { kind: 'software', label: t('card.badgeSoftware') }
    }
    if (normalized === 'demo') {
      return { kind: 'demo', label: t('card.badgeDemo') }
    }
    if (normalized === '0' || normalized === 'game' || normalized === 'mod') {
      return null
    }
  }

  const title = String(input.title || '').trim()
  if (!title) return null
  if (MUSIC_RE.test(title)) return { kind: 'music', label: t('card.badgeMusic') }
  if (DEMO_RE.test(title)) return { kind: 'demo', label: t('card.badgeDemo') }
  if (DLC_RE.test(title)) return { kind: 'dlc', label: t('card.badgeDlc') }
  return null
}

/**
 * Resolve top-left card type badge for SearchResult (includes subtle "本体" / "GAME" label for base games).
 */
export function resolveCardTypeBadge(input: {
  type?: string
  appType?: string | number | null
  title?: string
}): CardTypeBadge | null {
  const nonGame = resolveNonGameBadge(input)
  if (nonGame) return nonGame
  const itemType = String(input.type || '').toLowerCase()
  if (itemType === 'titan_protocol' || itemType === 'game') {
    return { kind: 'game', label: t('card.badgeBaseGame') }
  }
  return null
}
