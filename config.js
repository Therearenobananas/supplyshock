// Site settings. Everything a person needs to change lives here.
//
// To make the buy buttons live: paste a Stripe (or any) payment link for each
// plan below. A Stripe Payment Link looks like https://buy.stripe.com/xxxxxxxx.
// Leave a plan empty and its button shows the "checkout opening soon" message
// instead of a dead link.
window.SITE_CONFIG = {
  brand: "Supply Shock",
  owner: "Joshua Budd",
  email: "REPLACE_WITH_CONTACT_EMAIL",       // shown in the footer once set
  demoUrl: "https://therearenobananas.github.io/supply-shock/",
  siteUrl: "https://therearenobananas.github.io/supplyshock/",
  turnaround: "five business days",
  plans: {
    review: {
      name: "Shock Review",
      price: 2900,
      cadence: "one-off",
      paymentLink: ""                        // paste the payment link here
    },
    monitor: {
      name: "Risk Monitor",
      price: 1450,
      cadence: "per month",
      paymentLink: ""                        // paste the payment link here
    }
  }
};
