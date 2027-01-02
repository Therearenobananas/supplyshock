// Site settings. Everything a person needs to change lives here.
//
// To make the buy buttons live: paste a Stripe (or any) payment link for each
// plan below. A Stripe Payment Link looks like https://buy.stripe.com/xxxxxxxx.
// Leave a plan empty and its button shows the "checkout opening soon" message
// instead of a dead link.
//
// On each payment link, set the after-payment redirect to
//   https://therearenobananas.github.io/supplyshock/intake.html
// so a buyer lands on the intake form the moment they have paid. Nothing else
// has to be wired for the funnel to work.
window.SITE_CONFIG = {
  brand: "Supply Shock",
  owner: "Joshua Budd",
  email: "joshua.d.budd@gmail.com",           // public contact line
  demoInbox: "joshua.d.budd@gmail.com",       // where demo requests are emailed
  web3formsKey: "08ab18f0-661c-46f8-898a-cad2cda77ac7",  // free form backend (Web3Forms). Public key, safe in page code. Clear it and the form falls back to opening the visitor's mail app.
  formspreeId: "",                            // optional alternative: a Formspree form id does the same job
  demoUrl: "https://therearenobananas.github.io/supply-shock/",
  siteUrl: "https://therearenobananas.github.io/supplyshock/",
  turnaround: "five business days",
  plans: {
    review: {
      name: "Shock Review",
      price: 1450,
      cadence: "one-off",
      paymentLink: ""                        // paste the payment link here
    },
    monitor: {
      name: "Risk Monitor",
      price: 725,
      cadence: "per month",
      paymentLink: ""                        // paste the payment link here
    }
  }
};
