/**
 * /cart — public cart page (locale-agnostic).
 *
 * Lists the current cart's items, price snapshot vs current price,
 * quantity controls, remove buttons, subtotal. Empty state links
 * back to /en/products. Checkout button posts to /checkout.
 */
import { error, redirect } from "@sveltejs/kit";
import { CartService } from "$plugins/shop/cart-service";
import { ensureCartSession } from "$plugins/shop/cart-cookie";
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
  const sessionId = ensureCartSession(cookies);
  const svc = new CartService(env.DB);
  const cart = await svc.ensureCart({
    sessionId,
    userId: locals.user?.id,
  });

  // Recovery-email link: ?restore=<signed token>. A valid, unused token
  // copies the lapsed checkout's items into THIS visitor's cart (it never
  // hands over the old cart or its session), then drops the parameter so
  // a reload or a shared URL carries nothing.
  const restore = url.searchParams.get("restore");
  if (restore !== null) {
    const sourceCartId = await verifyRestoreToken(
      env.BETTER_AUTH_SECRET,
      restore,
    );
    if (sourceCartId) {
      await svc.restoreRecoveredCart(sourceCartId, cart.id);
    }
    const clean = new URL(url);
    clean.searchParams.delete("restore");
    throw redirect(303, clean.pathname + clean.search);
  }

  const items = await svc.listCartItems(cart.id);
  const subtotal = items.reduce(
    (sum, i) => sum + i.priceSatangAtAdd * i.quantity,
    0,
  );
  const priceChanges = items.filter(
    (i) => i.priceSatangAtAdd !== i.currentPriceSatang,
  );
  return {
    cart: {
      id: cart.id,
      status: cart.status,
    },
    items,
    subtotalSatang: subtotal,
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    priceChanges,
  };
};
