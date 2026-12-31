/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as analytics from "../analytics.js";
import type * as analytics_model from "../analytics/model.js";
import type * as analytics_reads from "../analytics/reads.js";
import type * as apiTokens from "../apiTokens.js";
import type * as apiTokens_cleanup from "../apiTokens/cleanup.js";
import type * as apiTokens_http from "../apiTokens/http.js";
import type * as apiTokens_policy from "../apiTokens/policy.js";
import type * as apiTokens_resolve from "../apiTokens/resolve.js";
import type * as blocks from "../blocks.js";
import type * as bookmarks from "../bookmarks.js";
import type * as bookmarks_read from "../bookmarks/read.js";
import type * as categories from "../categories.js";
import type * as chat from "../chat.js";
import type * as chat_rules from "../chat/rules.js";
import type * as chat_types from "../chat/types.js";
import type * as chat_write from "../chat/write.js";
import type * as comments from "../comments.js";
import type * as comments_counters from "../comments/counters.js";
import type * as comments_rules from "../comments/rules.js";
import type * as comments_types from "../comments/types.js";
import type * as comments_view from "../comments/view.js";
import type * as comments_write from "../comments/write.js";
import type * as configuration from "../configuration.js";
import type * as crons from "../crons.js";
import type * as discovery from "../discovery.js";
import type * as discovery_affinity from "../discovery/affinity.js";
import type * as discovery_categoryRules from "../discovery/categoryRules.js";
import type * as discovery_configuration from "../discovery/configuration.js";
import type * as discovery_score from "../discovery/score.js";
import type * as discovery_scores from "../discovery/scores.js";
import type * as discovery_visibility from "../discovery/visibility.js";
import type * as feed from "../feed.js";
import type * as feed_fanout from "../feed/fanout.js";
import type * as feed_migrations from "../feed/migrations.js";
import type * as feed_pool from "../feed/pool.js";
import type * as follows from "../follows.js";
import type * as follows_hooks from "../follows/hooks.js";
import type * as follows_types from "../follows/types.js";
import type * as graph_counters from "../graph/counters.js";
import type * as graph_follows from "../graph/follows.js";
import type * as graph_people from "../graph/people.js";
import type * as hashtags from "../hashtags.js";
import type * as http from "../http.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_linkPreviewFetch from "../lib/linkPreviewFetch.js";
import type * as lib_linkPreviews from "../lib/linkPreviews.js";
import type * as lib_messageLinkPreviewFetch from "../lib/messageLinkPreviewFetch.js";
import type * as lib_messageLinkPreviews from "../lib/messageLinkPreviews.js";
import type * as lib_rateLimits from "../lib/rateLimits.js";
import type * as lib_spam from "../lib/spam.js";
import type * as lib_validators from "../lib/validators.js";
import type * as lib_visibility from "../lib/visibility.js";
import type * as lib_webLinks from "../lib/webLinks.js";
import type * as live from "../live.js";
import type * as live_access from "../live/access.js";
import type * as live_channel from "../live/channel.js";
import type * as live_hooks from "../live/hooks.js";
import type * as live_livePosts from "../live/livePosts.js";
import type * as live_presence from "../live/presence.js";
import type * as live_providers_mux_client from "../live/providers/mux/client.js";
import type * as live_providers_mux_config from "../live/providers/mux/config.js";
import type * as live_providers_mux_sanitize from "../live/providers/mux/sanitize.js";
import type * as live_providers_mux_service from "../live/providers/mux/service.js";
import type * as live_providers_mux_types from "../live/providers/mux/types.js";
import type * as live_providers_mux_webhooks from "../live/providers/mux/webhooks.js";
import type * as live_providers_types from "../live/providers/types.js";
import type * as live_rules from "../live/rules.js";
import type * as live_stateMachine from "../live/stateMachine.js";
import type * as live_status from "../live/status.js";
import type * as live_thumbnails from "../live/thumbnails.js";
import type * as live_types from "../live/types.js";
import type * as live_viewer from "../live/viewer.js";
import type * as live_viewerRules from "../live/viewerRules.js";
import type * as live_webhooks from "../live/webhooks.js";
import type * as media from "../media.js";
import type * as media_assets from "../media/assets.js";
import type * as media_publicImage from "../media/publicImage.js";
import type * as media_r2 from "../media/r2.js";
import type * as media_rules from "../media/rules.js";
import type * as media_serve from "../media/serve.js";
import type * as media_tokens from "../media/tokens.js";
import type * as media_video from "../media/video.js";
import type * as memberships from "../memberships.js";
import type * as memberships_checkout from "../memberships/checkout.js";
import type * as memberships_config from "../memberships/config.js";
import type * as memberships_rules from "../memberships/rules.js";
import type * as memberships_stripeCleanup from "../memberships/stripeCleanup.js";
import type * as memberships_stripeClient from "../memberships/stripeClient.js";
import type * as memberships_webhook from "../memberships/webhook.js";
import type * as messages from "../messages.js";
import type * as messages_attachmentRules from "../messages/attachmentRules.js";
import type * as messages_serveAttachment from "../messages/serveAttachment.js";
import type * as moderation from "../moderation.js";
import type * as moderation_bans from "../moderation/bans.js";
import type * as moderation_channel from "../moderation/channel.js";
import type * as moderation_reportRules from "../moderation/reportRules.js";
import type * as moderation_reportTarget from "../moderation/reportTarget.js";
import type * as moderation_rules from "../moderation/rules.js";
import type * as moderation_siteActions from "../moderation/siteActions.js";
import type * as moderation_types from "../moderation/types.js";
import type * as mutes from "../mutes.js";
import type * as news from "../news.js";
import type * as news_categories from "../news/categories.js";
import type * as news_feeds from "../news/feeds.js";
import type * as news_headlines from "../news/headlines.js";
import type * as news_publisherPages from "../news/publisherPages.js";
import type * as news_refresh from "../news/refresh.js";
import type * as news_rss from "../news/rss.js";
import type * as notifications from "../notifications.js";
import type * as notifications_fanout from "../notifications/fanout.js";
import type * as notifications_notify from "../notifications/notify.js";
import type * as notifications_pool from "../notifications/pool.js";
import type * as notifications_preferences from "../notifications/preferences.js";
import type * as notifications_types from "../notifications/types.js";
import type * as notifications_view from "../notifications/view.js";
import type * as postShares from "../postShares.js";
import type * as posts from "../posts.js";
import type * as posts_access from "../posts/access.js";
import type * as posts_counters from "../posts/counters.js";
import type * as posts_linkPreviewFetch from "../posts/linkPreviewFetch.js";
import type * as posts_linkPreviews from "../posts/linkPreviews.js";
import type * as posts_mediaTiles from "../posts/mediaTiles.js";
import type * as posts_parse from "../posts/parse.js";
import type * as posts_rules from "../posts/rules.js";
import type * as posts_serveShareCard from "../posts/serveShareCard.js";
import type * as posts_share from "../posts/share.js";
import type * as posts_shareCardImage from "../posts/shareCardImage.js";
import type * as posts_shareCardRender from "../posts/shareCardRender.js";
import type * as posts_shareCardStore from "../posts/shareCardStore.js";
import type * as posts_shareLimits from "../posts/shareLimits.js";
import type * as posts_shares from "../posts/shares.js";
import type * as posts_types from "../posts/types.js";
import type * as posts_video from "../posts/video.js";
import type * as posts_view from "../posts/view.js";
import type * as posts_write from "../posts/write.js";
import type * as premium from "../premium.js";
import type * as premium_checkout from "../premium/checkout.js";
import type * as premium_config from "../premium/config.js";
import type * as premium_stripeClient from "../premium/stripeClient.js";
import type * as premium_webhook from "../premium/webhook.js";
import type * as profiles from "../profiles.js";
import type * as profiles_fields from "../profiles/fields.js";
import type * as profiles_migrations from "../profiles/migrations.js";
import type * as profiles_types from "../profiles/types.js";
import type * as profiles_username from "../profiles/username.js";
import type * as profiles_view from "../profiles/view.js";
import type * as reactions from "../reactions.js";
import type * as reactions_counters from "../reactions/counters.js";
import type * as reactions_liveCounters from "../reactions/liveCounters.js";
import type * as reactions_liveRules from "../reactions/liveRules.js";
import type * as reactions_read from "../reactions/read.js";
import type * as reels from "../reels.js";
import type * as reels_list from "../reels/list.js";
import type * as reels_migrations from "../reels/migrations.js";
import type * as reels_rules from "../reels/rules.js";
import type * as reports from "../reports.js";
import type * as reposts from "../reposts.js";
import type * as reposts_counters from "../reposts/counters.js";
import type * as reposts_read from "../reposts/read.js";
import type * as reposts_write from "../reposts/write.js";
import type * as search from "../search.js";
import type * as search_content from "../search/content.js";
import type * as search_people from "../search/people.js";
import type * as search_query from "../search/query.js";
import type * as settings from "../settings.js";
import type * as users from "../users.js";
import type * as users_deletion from "../users/deletion.js";
import type * as users_deletionProvider from "../users/deletionProvider.js";
import type * as users_deletionRows from "../users/deletionRows.js";
import type * as users_deletionTargets from "../users/deletionTargets.js";
import type * as users_identity from "../users/identity.js";
import type * as users_status from "../users/status.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  analytics: typeof analytics;
  "analytics/model": typeof analytics_model;
  "analytics/reads": typeof analytics_reads;
  apiTokens: typeof apiTokens;
  "apiTokens/cleanup": typeof apiTokens_cleanup;
  "apiTokens/http": typeof apiTokens_http;
  "apiTokens/policy": typeof apiTokens_policy;
  "apiTokens/resolve": typeof apiTokens_resolve;
  blocks: typeof blocks;
  bookmarks: typeof bookmarks;
  "bookmarks/read": typeof bookmarks_read;
  categories: typeof categories;
  chat: typeof chat;
  "chat/rules": typeof chat_rules;
  "chat/types": typeof chat_types;
  "chat/write": typeof chat_write;
  comments: typeof comments;
  "comments/counters": typeof comments_counters;
  "comments/rules": typeof comments_rules;
  "comments/types": typeof comments_types;
  "comments/view": typeof comments_view;
  "comments/write": typeof comments_write;
  configuration: typeof configuration;
  crons: typeof crons;
  discovery: typeof discovery;
  "discovery/affinity": typeof discovery_affinity;
  "discovery/categoryRules": typeof discovery_categoryRules;
  "discovery/configuration": typeof discovery_configuration;
  "discovery/score": typeof discovery_score;
  "discovery/scores": typeof discovery_scores;
  "discovery/visibility": typeof discovery_visibility;
  feed: typeof feed;
  "feed/fanout": typeof feed_fanout;
  "feed/migrations": typeof feed_migrations;
  "feed/pool": typeof feed_pool;
  follows: typeof follows;
  "follows/hooks": typeof follows_hooks;
  "follows/types": typeof follows_types;
  "graph/counters": typeof graph_counters;
  "graph/follows": typeof graph_follows;
  "graph/people": typeof graph_people;
  hashtags: typeof hashtags;
  http: typeof http;
  "lib/auth": typeof lib_auth;
  "lib/errors": typeof lib_errors;
  "lib/linkPreviewFetch": typeof lib_linkPreviewFetch;
  "lib/linkPreviews": typeof lib_linkPreviews;
  "lib/messageLinkPreviewFetch": typeof lib_messageLinkPreviewFetch;
  "lib/messageLinkPreviews": typeof lib_messageLinkPreviews;
  "lib/rateLimits": typeof lib_rateLimits;
  "lib/spam": typeof lib_spam;
  "lib/validators": typeof lib_validators;
  "lib/visibility": typeof lib_visibility;
  "lib/webLinks": typeof lib_webLinks;
  live: typeof live;
  "live/access": typeof live_access;
  "live/channel": typeof live_channel;
  "live/hooks": typeof live_hooks;
  "live/livePosts": typeof live_livePosts;
  "live/presence": typeof live_presence;
  "live/providers/mux/client": typeof live_providers_mux_client;
  "live/providers/mux/config": typeof live_providers_mux_config;
  "live/providers/mux/sanitize": typeof live_providers_mux_sanitize;
  "live/providers/mux/service": typeof live_providers_mux_service;
  "live/providers/mux/types": typeof live_providers_mux_types;
  "live/providers/mux/webhooks": typeof live_providers_mux_webhooks;
  "live/providers/types": typeof live_providers_types;
  "live/rules": typeof live_rules;
  "live/stateMachine": typeof live_stateMachine;
  "live/status": typeof live_status;
  "live/thumbnails": typeof live_thumbnails;
  "live/types": typeof live_types;
  "live/viewer": typeof live_viewer;
  "live/viewerRules": typeof live_viewerRules;
  "live/webhooks": typeof live_webhooks;
  media: typeof media;
  "media/assets": typeof media_assets;
  "media/publicImage": typeof media_publicImage;
  "media/r2": typeof media_r2;
  "media/rules": typeof media_rules;
  "media/serve": typeof media_serve;
  "media/tokens": typeof media_tokens;
  "media/video": typeof media_video;
  memberships: typeof memberships;
  "memberships/checkout": typeof memberships_checkout;
  "memberships/config": typeof memberships_config;
  "memberships/rules": typeof memberships_rules;
  "memberships/stripeCleanup": typeof memberships_stripeCleanup;
  "memberships/stripeClient": typeof memberships_stripeClient;
  "memberships/webhook": typeof memberships_webhook;
  messages: typeof messages;
  "messages/attachmentRules": typeof messages_attachmentRules;
  "messages/serveAttachment": typeof messages_serveAttachment;
  moderation: typeof moderation;
  "moderation/bans": typeof moderation_bans;
  "moderation/channel": typeof moderation_channel;
  "moderation/reportRules": typeof moderation_reportRules;
  "moderation/reportTarget": typeof moderation_reportTarget;
  "moderation/rules": typeof moderation_rules;
  "moderation/siteActions": typeof moderation_siteActions;
  "moderation/types": typeof moderation_types;
  mutes: typeof mutes;
  news: typeof news;
  "news/categories": typeof news_categories;
  "news/feeds": typeof news_feeds;
  "news/headlines": typeof news_headlines;
  "news/publisherPages": typeof news_publisherPages;
  "news/refresh": typeof news_refresh;
  "news/rss": typeof news_rss;
  notifications: typeof notifications;
  "notifications/fanout": typeof notifications_fanout;
  "notifications/notify": typeof notifications_notify;
  "notifications/pool": typeof notifications_pool;
  "notifications/preferences": typeof notifications_preferences;
  "notifications/types": typeof notifications_types;
  "notifications/view": typeof notifications_view;
  postShares: typeof postShares;
  posts: typeof posts;
  "posts/access": typeof posts_access;
  "posts/counters": typeof posts_counters;
  "posts/linkPreviewFetch": typeof posts_linkPreviewFetch;
  "posts/linkPreviews": typeof posts_linkPreviews;
  "posts/mediaTiles": typeof posts_mediaTiles;
  "posts/parse": typeof posts_parse;
  "posts/rules": typeof posts_rules;
  "posts/serveShareCard": typeof posts_serveShareCard;
  "posts/share": typeof posts_share;
  "posts/shareCardImage": typeof posts_shareCardImage;
  "posts/shareCardRender": typeof posts_shareCardRender;
  "posts/shareCardStore": typeof posts_shareCardStore;
  "posts/shareLimits": typeof posts_shareLimits;
  "posts/shares": typeof posts_shares;
  "posts/types": typeof posts_types;
  "posts/video": typeof posts_video;
  "posts/view": typeof posts_view;
  "posts/write": typeof posts_write;
  premium: typeof premium;
  "premium/checkout": typeof premium_checkout;
  "premium/config": typeof premium_config;
  "premium/stripeClient": typeof premium_stripeClient;
  "premium/webhook": typeof premium_webhook;
  profiles: typeof profiles;
  "profiles/fields": typeof profiles_fields;
  "profiles/migrations": typeof profiles_migrations;
  "profiles/types": typeof profiles_types;
  "profiles/username": typeof profiles_username;
  "profiles/view": typeof profiles_view;
  reactions: typeof reactions;
  "reactions/counters": typeof reactions_counters;
  "reactions/liveCounters": typeof reactions_liveCounters;
  "reactions/liveRules": typeof reactions_liveRules;
  "reactions/read": typeof reactions_read;
  reels: typeof reels;
  "reels/list": typeof reels_list;
  "reels/migrations": typeof reels_migrations;
  "reels/rules": typeof reels_rules;
  reports: typeof reports;
  reposts: typeof reposts;
  "reposts/counters": typeof reposts_counters;
  "reposts/read": typeof reposts_read;
  "reposts/write": typeof reposts_write;
  search: typeof search;
  "search/content": typeof search_content;
  "search/people": typeof search_people;
  "search/query": typeof search_query;
  settings: typeof settings;
  users: typeof users;
  "users/deletion": typeof users_deletion;
  "users/deletionProvider": typeof users_deletionProvider;
  "users/deletionRows": typeof users_deletionRows;
  "users/deletionTargets": typeof users_deletionTargets;
  "users/identity": typeof users_identity;
  "users/status": typeof users_status;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  r2: import("@convex-dev/r2/_generated/component.js").ComponentApi<"r2">;
  stripe: import("@convex-dev/stripe/_generated/component.js").ComponentApi<"stripe">;
  premiumStripe: import("@convex-dev/stripe/_generated/component.js").ComponentApi<"premiumStripe">;
  shardedCounter: import("@convex-dev/sharded-counter/_generated/component.js").ComponentApi<"shardedCounter">;
  feedPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"feedPool">;
  notifyPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"notifyPool">;
  deletionPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"deletionPool">;
  mux: import("@mux/convex/_generated/component.js").ComponentApi<"mux">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  presence: import("@convex-dev/presence/_generated/component.js").ComponentApi<"presence">;
};
