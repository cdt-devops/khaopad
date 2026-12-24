/**
 * /cart — public cart page (locale-agnostic).
 *
 * Lists the current cart's items, price snapshot vs current price,
 * quantity controls, remove buttons, subtotal. Empty state links
 * back to /en/products. Checkout button posts to /checkout.
 */
import { error, redirect } from "@sveltejs/kit";
import { CartService } from "$plugins/shop/cart-service";
import { ensureCartSession, readCartSession } from "$plugins/shop/cart-cookie";
import { verifyRestoreToken } from "$plugins/shop/abandoned-cart-email";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({
  platform,
  cookies,
  locals,
  depends,
  url,
}) => {
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  // Lets the page's qty/remove handlers refresh via
  // invalidate('/api/shop/cart') instead of a full location.reload().
  depends("/api/shop/cart");
  const svc = new CartService(env.DB);

  // Recovery-email link: ?restore=<signed token>. A valid, unused token
  // copies the lapsed checkout's items into THIS visitor's cart (it never
  // hands over the old cart or its session), then drops the parameter so
  // a reload or a shared URL carries nothing. This is the only path on
  // this page that mints the cart cookie and row: the visitor needs a
  // cart of their own to receive the items.
  const restore = url.searchParams.get("restore");
  if (restore !== null) {
    const sourceCartId = await verifyRestoreToken(
      env.BETTER_AUTH_SECRET,
      restore,
    );
    if (sourceCartId) {
      const target = await svc.ensureCart({
        sessionId: ensureCartSession(cookies),
        userId: locals.user?.id,
      });
      await svc.restoreRecoveredCart(sourceCartId, target.id);
    }
    const clean = new URL(url);
    clean.searchParams.delete("restore");
    throw redirect(303, clean.pathname + clean.search);
  }

  // Read-only (no cookie minted, no row inserted): the cart row is
  // created by the first add-to-cart, not by looking at an empty cart.
  const sessionId = readCartSession(cookies);
  const cart = sessionId
    ? await svc.findCart({ sessionId, userId: locals.user?.id ?? null })
    : null;
  const items = cart ? await svc.listCartItems(cart.id) : [];
  const subtotal = items.reduce(
    (sum, i) => sum + i.priceSatangAtAdd * i.quantity,
    0,
  );
  const priceChanges = items.filter(
    (i) => i.priceSatangAtAdd !== i.currentPriceSatang,
  );
  return {
    cart: cart ? { id: cart.id, status: cart.status } : null,
    items,
    subtotalSatang: subtotal,
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    priceChanges,
  };
};
