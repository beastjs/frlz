/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as http from "../http.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_validators from "../lib/validators.js";
import type * as media from "../media.js";
import type * as media_assets from "../media/assets.js";
import type * as media_r2 from "../media/r2.js";
import type * as media_rules from "../media/rules.js";
import type * as media_serve from "../media/serve.js";
import type * as profiles from "../profiles.js";
import type * as profiles_fields from "../profiles/fields.js";
import type * as profiles_types from "../profiles/types.js";
import type * as profiles_username from "../profiles/username.js";
import type * as profiles_view from "../profiles/view.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  http: typeof http;
  "lib/auth": typeof lib_auth;
  "lib/errors": typeof lib_errors;
  "lib/validators": typeof lib_validators;
  media: typeof media;
  "media/assets": typeof media_assets;
  "media/r2": typeof media_r2;
  "media/rules": typeof media_rules;
  "media/serve": typeof media_serve;
  profiles: typeof profiles;
  "profiles/fields": typeof profiles_fields;
  "profiles/types": typeof profiles_types;
  "profiles/username": typeof profiles_username;
  "profiles/view": typeof profiles_view;
  users: typeof users;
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
};
