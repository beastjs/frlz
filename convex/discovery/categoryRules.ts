export const CATEGORY_LIMIT = 100;
export const CATEGORY_NAME_MAX = 48;
export const CATEGORY_SLUG_MAX = 48;

export function categoryNameProblem(name: string): string | null {
  const length = Array.from(name.trim()).length;
  return length > 0 && length <= CATEGORY_NAME_MAX ? null : `Enter a name up to ${CATEGORY_NAME_MAX} characters.`;
}

export function categorySlugProblem(slug: string): string | null {
  return slug.length <= CATEGORY_SLUG_MAX && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    ? null : `Enter a URL slug up to ${CATEGORY_SLUG_MAX} characters using lowercase letters, numbers, and single hyphens.`;
}
