/**
 * Client-Side DOM Security Shield
 * Protects against XSS injection via innerHTML/insertAdjacentHTML/document.write,
 * blocks dangerous URI schemes, and guards against unauthorized framing.
 */
(function () {
  "use strict";

  // 1. Frame-busting / Clickjacking protection
  try {
    if (window.top !== window.self) {
      window.top.location = window.self.location;
    }
  } catch (_) {
    // Cross-origin frame blocked by browser SOP
  }

  // 2. Neutralize document.write / document.writeln
  if (typeof document.write === "function") {
    document.write = function () {};
    document.writeln = function () {};
  }

  // 3. Sanitize dangerous HTML payloads before DOM insertion
  const DANGEROUS_TAGS_RE = /<\s*(script|iframe|object|embed|applet|base|meta|link)\b[^>]*>([\s\S]*?<\s*\/\s*\1\s*>)?/gi;
  const DANGEROUS_ATTR_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
  const DANGEROUS_URI_RE = /(href|src|xlink:href)\s*=\s*(["'])\s*(javascript|vbscript|data:text\/html)[^"']*\2/gi;

  function sanitizeHtml(html) {
    if (typeof html !== "string") return html;
    return html
      .replace(DANGEROUS_TAGS_RE, "")
      .replace(DANGEROUS_ATTR_RE, "")
      .replace(DANGEROUS_URI_RE, '$1=$2#$2');
  }

  const innerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  if (innerHtmlDesc && typeof innerHtmlDesc.set === "function") {
    Object.defineProperty(Element.prototype, "innerHTML", {
      configurable: false,
      enumerable: innerHtmlDesc.enumerable,
      get: innerHtmlDesc.get,
      set: function (value) {
        return innerHtmlDesc.set.call(this, sanitizeHtml(value));
      }
    });
  }

  const origInsertAdjacentHTML = Element.prototype.insertAdjacentHTML;
  if (typeof origInsertAdjacentHTML === "function") {
    Element.prototype.insertAdjacentHTML = function (position, text) {
      return origInsertAdjacentHTML.call(this, position, sanitizeHtml(text));
    };
  }
})();
