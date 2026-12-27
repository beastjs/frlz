// Using media_assets from other domains: profiles (avatar, cover) and posts.
import type { Doc, Id } from '../_generated/dataModel'
import { env, type QueryCtx } from '../_generated/server'
import { fail } from '../lib/errors'
import { r2Configured } from './r2'
import { type ImageReader, postImageToken, readerImageToken } from './tokens'

/**
 * The caller's own uploaded, confirmed image, for attaching to something they own.
 * `NOT_FOUND` when it is gone, `FORBIDDEN` when someone else uploaded it, `VALIDATION`
 * when it is not an image or its upload was never confirmed.
 */
export async function requireOwnReadyImage(
  ctx: QueryCtx,
  ownerId: Id<'users'>,
  assetId: Id<'media_assets'>
): Promise<Doc<'media_assets'>> {
  const asset = await ctx.db.get('media_assets', assetId)
  if (asset === null) return fail('NOT_FOUND')
  if (asset.ownerId !== ownerId) return fail('FORBIDDEN')
  if (asset.kind !== 'image') return fail('VALIDATION', 'Choose an image.')
  if (asset.status !== 'ready' || asset.r2Key === undefined)
    return fail('VALIDATION', "That upload didn't finish. Try again.")
  return asset
}

/** The R2 key of a ready image, or null: what /img/<assetId> may serve. */
export function servableImageKey(asset: Doc<'media_assets'> | null): string | null {
  if (asset === null || asset.kind !== 'image' || asset.status !== 'ready' || asset.r2Key === undefined) return null
  return asset.r2Key
}

/**
 * The URL clients use for a ready avatar or cover: `<site>/img/<assetId>`, which never changes, so
 * cached query results never hold an expired link (the route signs a fresh R2 URL per
 * request). Null when there is no such image, or R2 is not configured on this
 * deployment (the UI then shows its fallback instead of a broken image).
 */
export async function imageUrl(ctx: QueryCtx, assetId: Id<'media_assets'> | undefined): Promise<string | null> {
  if (assetId === undefined || !r2Configured()) return null
  if (servableImageKey(await ctx.db.get('media_assets', assetId)) === null) return null
  return `${env.CONVEX_SITE_URL}/img/${assetId}`
}

/**
 * The URL for an image attached to a post: `<site>/img/<assetId>?t=<token>` (see
 * media/tokens.ts). Only call it for a viewer `canViewPost` lets see the post: the URL
 * is the permission. An "Only you" post's needs `reader`, who the URL is for: it works
 * only while they may see the post. Null when there is no such image, or R2 or
 * IMAGE_URL_SECRET is not configured.
 */
export async function postImageUrl(
  ctx: QueryCtx,
  assetId: Id<'media_assets'>,
  reader?: ImageReader
): Promise<string | null> {
  if (!r2Configured()) return null
  if (servableImageKey(await ctx.db.get('media_assets', assetId)) === null) return null
  const token = reader === undefined ? await postImageToken(assetId) : await readerImageToken(assetId, reader)
  if (token === null) return null
  return `${env.CONVEX_SITE_URL}/img/${assetId}?t=${token}${reader === undefined ? '' : `&v=${reader.userId}`}`
}
