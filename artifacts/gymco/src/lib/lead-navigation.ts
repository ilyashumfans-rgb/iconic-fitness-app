const appBasePath = import.meta.env.BASE_URL.replace(/\/+$/, "");

export function redirectToLeadThankYou() {
  window.location.assign(`${appBasePath}/thank-you`);
}
