/**
 * /cart — public cart page (locale-agnostic).
 *
 * Lists the current cart's items, price snapshot vs current price,
 * quantity controls, remove buttons, subtotal. Empty state links
 * back to /en/products. Checkout button posts to /checkout.
 */
import { error } from "@sveltejs/kit";
import { CartService } from "$plugins/shop/cart-service";
import { readCartSession } from "$plugins/shop/cart-cookie";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({
  platform,
  cookies,
  locals,
  depends,
}) => {
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  // Lets the page's qty/remove handlers refresh via
  // invalidate('/api/shop/cart') instead of a full location.reload().
  depends("/api/shop/cart");
  // Read-only (no cookie minted, no row inserted): the cart row is
  // created by the first add-to-cart, not by looking at an empty cart.
  const sessionId = readCartSession(cookies);
  const svc = new CartService(env.DB);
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
