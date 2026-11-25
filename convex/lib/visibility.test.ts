// The visibility rulebook (Review Focus 2). Feeds, search, hashtags, reposts,
// notifications and live access all ask these helpers, so the tables below pin every
// combination. Follows and blocks are written straight to the tables here: these tests
// are about what the rules conclude from the rows, not how the rows get there.
import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { setup, signUp, type Test } from "../test/helpers.testing";
import type { PostStatus, PostVisibility } from "./validators";
import {
  authorAccess,
  authorAccessCache,
  canViewPost,
  canViewPostWith,
  canViewProfileContent,
  isBlockedEither,
  isFollowing,
  isMuted,
  type VisibilityPost,
} from "./visibility";

type Users = Id<"users">;

async function addFollow(t: Test, followerId: Users, followingId: Users): Promise<void> {
  await t.run((ctx) => ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() }));
}

async function addBlock(t: Test, blockerId: Users, blockedId: Users): Promise<void> {
  await t.run((ctx) => ctx.db.insert("blocks", { blockerId, blockedId }));
}

async function addMute(t: Test, muterId: Users, mutedId: Users): Promise<void> {
  await t.run((ctx) => ctx.db.insert("muted_users", { muterId, mutedId }));
}

const VIEWERS = ["anonymous", "stranger", "follower", "author", "blocked", "blocker"] as const;
type Viewer = (typeof VIEWERS)[number];
const VISIBILITIES = ["public", "followers", "private"] as const satisfies readonly PostVisibility[];

/**
 * One author and a viewer of each kind. `blocked`: the author blocked them; `blocker`:
 * they blocked the author. Both still hold a follow row, so the table proves a block
 * wins over a follow (in the app, blocking also deletes the follows).
 */
async function cast(account: "public" | "private") {
  const t = setup();
  const author = await signUp(t, "author", { isPrivate: account === "private" });
  const stranger = await signUp(t, "stranger");
  const follower = await signUp(t, "follower");
  const blocked = await signUp(t, "blocked");
  const blocker = await signUp(t, "blocker");
  for (const viewer of [follower, blocked, blocker]) await addFollow(t, viewer.userId, author.userId);
  await addBlock(t, author.userId, blocked.userId);
  await addBlock(t, blocker.userId, author.userId);
  const ids: Record<Viewer, Users | null> = {
    anonymous: null,
    stranger: stranger.userId,
    follower: follower.userId,
    author: author.userId,
    blocked: blocked.userId,
    blocker: blocker.userId,
  };
  return { t, authorId: author.userId, ids };
}

/** Who sees a published post: [visibility][viewer]. */
const PUBLISHED: Record<"public" | "private", Record<PostVisibility, Record<Viewer, boolean>>> = {
  public: {
    public: { anonymous: true, stranger: true, follower: true, author: true, blocked: false, blocker: false },
    followers: { anonymous: false, stranger: false, follower: true, author: true, blocked: false, blocker: false },
    private: { anonymous: false, stranger: false, follower: false, author: true, blocked: false, blocker: false },
  },
  private: {
    public: { anonymous: false, stranger: false, follower: true, author: true, blocked: false, blocker: false },
    followers: { anonymous: false, stranger: false, follower: true, author: true, blocked: false, blocker: false },
    private: { anonymous: false, stranger: false, follower: false, author: true, blocked: false, blocker: false },
  },
};

async function seen(t: Test, ids: Record<Viewer, Users | null>, post: VisibilityPost): Promise<Record<Viewer, boolean>> {
  const result = {} as Record<Viewer, boolean>;
  for (const viewer of VIEWERS) {
    result[viewer] = await t.run((ctx) => canViewPost(ctx, ids[viewer], post));
  }
  return result;
}

describe("canViewPost", () => {
  test.each(["public", "private"] as const)("canViewPost matrix (%s account)", async (account) => {
    const { t, authorId, ids } = await cast(account);
    const actual = {} as Record<PostVisibility, Record<Viewer, boolean>>;
    for (const visibility of VISIBILITIES) {
      actual[visibility] = await seen(t, ids, { authorId, visibility, status: "published" });
    }
    expect(actual).toEqual(PUBLISHED[account]);
  });

  test.each(["processing", "failed"] as const satisfies readonly PostStatus[])(
    "%s post is visible to the author only",
    async (status) => {
      for (const account of ["public", "private"] as const) {
        const { t, authorId, ids } = await cast(account);
        for (const visibility of VISIBILITIES) {
          expect(await seen(t, ids, { authorId, visibility, status })).toEqual({
            anonymous: false,
            stranger: false,
            follower: false,
            author: true,
            blocked: false,
            blocker: false,
          });
        }
      }
    },
  );

  test("deleted or removed post is never visible", async () => {
    const nobody = { anonymous: false, stranger: false, follower: false, author: false, blocked: false, blocker: false };
    for (const account of ["public", "private"] as const) {
      const { t, authorId, ids } = await cast(account);
      for (const visibility of VISIBILITIES) {
        expect(await seen(t, ids, { authorId, visibility, status: "removed" })).toEqual(nobody);
        for (const status of ["published", "processing", "failed", "removed"] as const) {
          expect(await seen(t, ids, { authorId, visibility, status, deletedAt: 1 })).toEqual(nobody);
        }
      }
    }
  });

  test("muting never hides a post", async () => {
    const { t, authorId, ids } = await cast("public");
    await addMute(t, ids.follower!, authorId);
    await addMute(t, ids.stranger!, authorId);
    await addMute(t, authorId, ids.follower!);
    const post = { authorId, visibility: "followers", status: "published" } as const;
    expect(await t.run((ctx) => canViewPost(ctx, ids.follower, post))).toBe(true);
    expect(await t.run((ctx) => canViewPost(ctx, ids.stranger, { ...post, visibility: "public" }))).toBe(true);
  });

  test("a deleted author's posts are not visible", async () => {
    const { t, authorId, ids } = await cast("public");
    await t.run((ctx) => ctx.db.patch("users", authorId, { status: "deleted" }));
    const post = { authorId, visibility: "public", status: "published" } as const;
    expect(await t.run((ctx) => canViewPost(ctx, ids.stranger, post))).toBe(false);
    expect(await t.run((ctx) => canViewPost(ctx, null, post))).toBe(false);
  });
});

describe("authorAccess and canViewPostWith", () => {
  const STATUSES = ["published", "processing", "failed", "removed"] as const satisfies readonly PostStatus[];

  test.each(["public", "private"] as const)("decide exactly as canViewPost (%s account)", async (account) => {
    const { t, authorId, ids } = await cast(account);
    let compared = 0;
    for (const viewer of VIEWERS) {
      const access = await t.run((ctx) => authorAccess(ctx, ids[viewer], authorId));
      // canViewContent is canViewProfileContent, read once per author.
      expect(access.canViewContent, viewer).toBe(await t.run((ctx) => canViewProfileContent(ctx, ids[viewer], authorId)));
      for (const visibility of VISIBILITIES) {
        for (const status of STATUSES) {
          for (const deletedAt of [undefined, 1]) {
            const post: VisibilityPost = deletedAt === undefined ? { authorId, visibility, status } : { authorId, visibility, status, deletedAt };
            const expected = await t.run((ctx) => canViewPost(ctx, ids[viewer], post));
            expect(canViewPostWith(access, ids[viewer], post), `${viewer} ${visibility} ${status} ${deletedAt}`).toBe(expected);
            compared++;
          }
        }
      }
    }
    expect(compared).toBe(VIEWERS.length * VISIBILITIES.length * STATUSES.length * 2);
  });

  test("reports follows and blocks for the viewer", async () => {
    const { t, authorId, ids } = await cast("public");
    const of = (viewer: Viewer) => t.run((ctx) => authorAccess(ctx, ids[viewer], authorId));
    expect(await of("follower")).toEqual({ canViewContent: true, follows: true, blocked: false });
    expect(await of("stranger")).toEqual({ canViewContent: true, follows: false, blocked: false });
    expect(await of("anonymous")).toEqual({ canViewContent: true, follows: false, blocked: false });
    expect(await of("blocked")).toEqual({ canViewContent: false, follows: true, blocked: true });
    expect(await of("blocker")).toEqual({ canViewContent: false, follows: true, blocked: true });
    expect(await of("author")).toEqual({ canViewContent: true, follows: false, blocked: false });
  });

  test("the per-call cache answers like authorAccess and reads each author once", async () => {
    const { t, authorId, ids } = await cast("private");
    await t.run(async (ctx) => {
      const access = authorAccessCache(ctx, ids.follower);
      const first = access(authorId);
      expect(access(authorId)).toBe(first);
      expect(await first).toEqual(await authorAccess(ctx, ids.follower, authorId));
      expect(await access(ids.stranger!)).toEqual(await authorAccess(ctx, ids.follower, ids.stranger!));
    });
  });
});

describe("canViewProfileContent", () => {
  test("private account hides content from strangers and anonymous viewers, shows it to followers and the owner", async () => {
    const { t, authorId, ids } = await cast("private");
    const result = {} as Record<Viewer, boolean>;
    for (const viewer of VIEWERS) result[viewer] = await t.run((ctx) => canViewProfileContent(ctx, ids[viewer], authorId));
    expect(result).toEqual({ anonymous: false, stranger: false, follower: true, author: true, blocked: false, blocker: false });
  });

  test("public account shows content to everyone outside a block", async () => {
    const { t, authorId, ids } = await cast("public");
    const result = {} as Record<Viewer, boolean>;
    for (const viewer of VIEWERS) result[viewer] = await t.run((ctx) => canViewProfileContent(ctx, ids[viewer], authorId));
    expect(result).toEqual({ anonymous: true, stranger: true, follower: true, author: true, blocked: false, blocker: false });
  });

  test("an account without a username or a deleted account has no visible content", async () => {
    const t = setup();
    const fresh = await signUp(t, "fresh", { claim: false });
    const gone = await signUp(t, "gone");
    const viewer = await signUp(t, "viewer");
    await t.run((ctx) => ctx.db.patch("users", gone.userId, { status: "deleted" }));
    expect(await t.run((ctx) => canViewProfileContent(ctx, viewer.userId, fresh.userId))).toBe(false);
    expect(await t.run((ctx) => canViewProfileContent(ctx, viewer.userId, gone.userId))).toBe(false);
    expect(await t.run((ctx) => canViewProfileContent(ctx, null, gone.userId))).toBe(false);
  });
});

describe("relationship checks", () => {
  test("isFollowing, isBlockedEither and isMuted are directional where they should be", async () => {
    const t = setup();
    const a = await signUp(t, "ana");
    const b = await signUp(t, "ben");
    const c = await signUp(t, "cyd");
    await addFollow(t, a.userId, b.userId);
    await addBlock(t, b.userId, c.userId);
    await addMute(t, a.userId, c.userId);
    await t.run(async (ctx) => {
      expect(await isFollowing(ctx, a.userId, b.userId)).toBe(true);
      expect(await isFollowing(ctx, b.userId, a.userId)).toBe(false);
      expect(await isBlockedEither(ctx, b.userId, c.userId)).toBe(true);
      expect(await isBlockedEither(ctx, c.userId, b.userId)).toBe(true);
      expect(await isBlockedEither(ctx, a.userId, c.userId)).toBe(false);
      expect(await isMuted(ctx, a.userId, c.userId)).toBe(true);
      expect(await isMuted(ctx, c.userId, a.userId)).toBe(false);
    });
  });
});
