/**
 * Fleet fork (#35): a chat opened in the repo page's pop-up is this app again in a frame, with
 * `?popup` in its first address; it shows the chat alone, without T3's chat list. Read once: the
 * chat route drops the parameter from the address.
 */
export const isChatPopup: boolean =
  typeof window !== "undefined" &&
  window.self !== window.top &&
  new URLSearchParams(window.location.search).has("popup");
