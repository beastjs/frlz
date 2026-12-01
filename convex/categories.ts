import { paginationOptsValidator, paginationResultValidator } from 'convex/server'
import { v } from 'convex/values'
import { internalMutation, mutation, query, type QueryCtx } from './_generated/server'
import { CATEGORY_LIMIT, categoryNameProblem, categorySlugProblem } from './discovery/categoryRules'
import { liveDefaultsRow } from './discovery/configuration'
import { getCurrentUser, requireRole } from './lib/auth'
import { fail } from './lib/errors'
import { authorAccessCache } from './lib/visibility'
import { sessionAccess } from './live/access'
import { replayCardOf } from './live/viewer'
import schema from './schema'

const DEFAULT_CATEGORIES = [
  ['gaming', 'Gaming'],
  ['music', 'Music'],
  ['art', 'Art'],
  ['finance', 'Finance'],
  ['fitness', 'Fitness'],
  ['education', 'Education'],
  ['tech', 'Tech'],
  ['irl', 'IRL'],
  ['casino', 'Casino'],
  ['code', 'Code']
] as const

const vCategory = schema.doc('categories')

function orderedCategories(ctx: QueryCtx) {
  return ctx.db.query('categories').withIndex('by_order').take(CATEGORY_LIMIT)
}

function categoryBySlug(ctx: QueryCtx, slug: string) {
  return ctx.db.query('categories').withIndex('by_slug', (q) => q.eq('slug', slug)).unique()
}

export const seed = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const categories = await orderedCategories(ctx)
    let nextOrder = (categories.at(-1)?.order ?? -1) + 1
    let slots = CATEGORY_LIMIT - categories.length
    for (const [slug, name] of DEFAULT_CATEGORIES) {
      if (slots === 0) break
      if (await categoryBySlug(ctx, slug)) continue
      await ctx.db.insert('categories', { slug, name, order: nextOrder++ })
      slots -= 1
    }
    return null
  }
})

export const list = query({
  args: {},
  returns: v.array(vCategory),
  handler: async (ctx) => (await orderedCategories(ctx)).filter((category) => !category.archived)
})

export const bySlug = query({
  args: { slug: v.string() },
  returns: v.union(vCategory, v.null()),
  handler: (ctx, { slug }) => categoryBySlug(ctx, slug)
})

export const adminList = query({
  args: {},
  returns: v.array(vCategory),
  handler: async (ctx) => {
    await requireRole(ctx, 'admin')
    return orderedCategories(ctx)
  }
})

export const create = mutation({
  args: { name: v.string(), slug: v.string() },
  returns: v.id('categories'),
  handler: async (ctx, args) => {
    await requireRole(ctx, 'admin')
    const name = args.name.trim()
    const slug = args.slug.trim().toLowerCase()
    const problem = categoryNameProblem(name) ?? categorySlugProblem(slug)
    if (problem) return fail('VALIDATION', problem)
    if (await categoryBySlug(ctx, slug)) return fail('VALIDATION', 'That category URL is already in use.')
    const categories = await orderedCategories(ctx)
    if (categories.length >= CATEGORY_LIMIT) return fail('VALIDATION', `The category limit is ${CATEGORY_LIMIT}.`)
    return ctx.db.insert('categories', { name, slug, order: (categories.at(-1)?.order ?? -1) + 1 })
  }
})

export const rename = mutation({
  args: { categoryId: v.id('categories'), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { categoryId, name }) => {
    await requireRole(ctx, 'admin')
    const problem = categoryNameProblem(name)
    if (problem) return fail('VALIDATION', problem)
    if (await ctx.db.get('categories', categoryId) === null) return fail('NOT_FOUND')
    await ctx.db.patch('categories', categoryId, { name: name.trim() })
    return null
  }
})

export const move = mutation({
  args: { categoryId: v.id('categories'), direction: v.union(v.literal('up'), v.literal('down')) },
  returns: v.null(),
  handler: async (ctx, { categoryId, direction }) => {
    await requireRole(ctx, 'admin')
    const categories = await orderedCategories(ctx)
    const index = categories.findIndex((category) => category._id === categoryId)
    if (index === -1) return fail('NOT_FOUND')
    const neighbor = index + (direction === 'up' ? -1 : 1)
    if (neighbor < 0 || neighbor >= categories.length) return null
    const category = categories[index]!
    categories[index] = categories[neighbor]!
    categories[neighbor] = category
    for (const [order, item] of categories.entries()) {
      if (item.order !== order) await ctx.db.patch('categories', item._id, { order })
    }
    return null
  }
})

export const setArchived = mutation({
  args: { categoryId: v.id('categories'), archived: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { categoryId, archived }) => {
    await requireRole(ctx, 'admin')
    if (await ctx.db.get('categories', categoryId) === null) return fail('NOT_FOUND')
    await ctx.db.patch('categories', categoryId, { archived: archived || undefined })
    if (archived) {
      const defaults = await liveDefaultsRow(ctx)
      if (defaults?.categoryId === categoryId) await ctx.db.patch('live_defaults', defaults._id, { categoryId: undefined })
    }
    return null
  }
})

const vReplayCard = v.object({
  sessionId: v.id('live_stream_sessions'),
  title: v.string(),
  startedAt: v.union(v.number(), v.null()),
  endedAt: v.union(v.number(), v.null()),
  thumbnailUrl: v.union(v.string(), v.null())
})

/** Ready public recordings in the category, newest first, that the caller may watch. */
export const replays = query({
  args: { categoryId: v.id('categories'), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vReplayCard),
  handler: async (ctx, args) => {
    const viewer = await getCurrentUser(ctx)
    const access = authorAccessCache(ctx, viewer?._id ?? null)
    const result = await ctx.db
      .query('live_stream_sessions')
      .withIndex('by_category_and_status_and_replay_and_visibility_and_ended', (q) =>
        q.eq('categoryId', args.categoryId).eq('status', 'ended').eq('replayStatus', 'ready').eq('visibility', 'public')
      )
      .order('desc')
      .paginate(args.paginationOpts)
    const cards = await Promise.all(
      result.page.map(async (session) => {
        if (session.startedAt === undefined || session.replaySignedPlaybackId === undefined) return null
        const verdict = await sessionAccess(ctx, viewer, session, { access: await access(session.creatorId) })
        return verdict.kind === 'granted' ? await replayCardOf(ctx, session) : null
      })
    )
    return { ...result, page: cards.filter((card) => card !== null) }
  }
})
