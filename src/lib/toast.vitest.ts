import { ConvexError } from "convex/values";
import { expect, test } from "vitest";
import { ERROR_MESSAGES } from "./errors";
import { onToastEvent, toast, type ToastEvent } from "./toast";

test("toasts raised before the Toaster mounts are delivered on subscribe, then live", () => {
  const id = toast.success("Saved");
  const seen: ToastEvent[] = [];
  const stop = onToastEvent((event) => seen.push(event));
  expect(seen).toEqual([{ action: "add", toast: { id, type: "success", title: "Saved", description: undefined } }]);

  toast.error(new ConvexError({ code: "USERNAME_TAKEN" }));
  expect(seen[1]).toMatchObject({ action: "add", toast: { type: "error", title: ERROR_MESSAGES.USERNAME_TAKEN } });

  toast.failure("Sign-in failed", "Try again.");
  expect(seen[2]).toMatchObject({ action: "add", toast: { type: "error", title: "Sign-in failed", description: "Try again." } });

  stop();
  toast.dismiss(id);
  expect(seen).toHaveLength(3);
});

test("a toast can carry a link", () => {
  const seen: ToastEvent[] = [];
  const stop = onToastEvent((event) => seen.push(event));
  toast.success("Posted", undefined, { label: "View", href: "/p/1" });
  stop();
  expect(seen.at(-1)).toMatchObject({ action: "add", toast: { title: "Posted", data: { link: { label: "View", href: "/p/1" } } } });
});
