import Stripe from "stripe";

// Read-only Stripe client for the Clients Page billing status. Keyed off
// STRIPE_SECRET_KEY; when unset the whole feature is a silent no-op and the
// page falls back to manual pills. Mirrors isPageSpeedConfigured().

const globalForStripe = globalThis as unknown as {
  stripeClient: Stripe | null | undefined;
};

export function isStripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY;
}

export function getStripe(): Stripe | null {
  if (!isStripeConfigured()) return null;
  if (globalForStripe.stripeClient === undefined) {
    globalForStripe.stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY!);
  }
  return globalForStripe.stripeClient;
}
