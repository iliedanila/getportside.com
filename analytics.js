(function () {
  "use strict";

  var PROXY_BASE = "https://license.getportside.com/e";
  var PROJECT_KEY = "phc_yGcmT3JVmoT9CEsJoZ8ow7GPwGtsxhtxDkimLEjtLrT7";
  var UI_HOST = "https://eu.posthog.com";
  var INSTALL_REF_RE = /^ps_[A-Za-z0-9_-]{8,64}$/;

  var geoCountry = null;
  var fromAppTrial = false;

  // Forward validated ?ref=ps_<id> from Portside's in-app Buy button to Stripe
  // Payment Link in memory only (no cookies or browser storage).
  function wireBuyAttribution() {
    try {
      var params = new URLSearchParams(window.location.search);
      var ref = params.get("ref");
      if (!ref || !INSTALL_REF_RE.test(ref)) {
        return;
      }
      fromAppTrial = true;
      var buyLinks = document.querySelectorAll("a[data-analytics-buy]");
      for (var i = 0; i < buyLinks.length; i++) {
        var link = buyLinks[i];
        var target = new URL(link.href);
        target.searchParams.set("client_reference_id", ref);
        link.href = target.toString();
      }
    } catch (_err) {
      // Ignore malformed URLs; leave the static Stripe link untouched.
    }
  }

  function scrubUrl(raw) {
    if (typeof raw !== "string") {
      return raw;
    }
    if (raw.indexOf("ref=") === -1 && raw.indexOf("client_reference_id=") === -1) {
      return raw;
    }
    try {
      var parsed = new URL(raw, window.location.origin);
      parsed.searchParams.delete("ref");
      parsed.searchParams.delete("client_reference_id");
      return parsed.toString();
    } catch (_err) {
      return raw;
    }
  }

  function beforeSend(event) {
    if (!event) {
      return event;
    }
    var props = event.properties || (event.properties = {});
    if (props.source_surface === undefined) {
      props.source_surface = "website";
    }
    if (geoCountry) {
      if (props.country === undefined) {
        props.country = geoCountry;
      }
      if (props.$geoip_country_code === undefined) {
        props.$geoip_country_code = geoCountry;
      }
    }
    if (fromAppTrial && props.from_app_trial === undefined) {
      props.from_app_trial = true;
    }
    var urlKeys = ["$current_url", "$referrer", "$raw_url", "href"];
    for (var i = 0; i < urlKeys.length; i++) {
      var key = urlKeys[i];
      if (typeof props[key] === "string") {
        props[key] = scrubUrl(props[key]);
      }
    }
    if (Array.isArray(props.$elements)) {
      props.$elements = props.$elements.map(function (el) {
        if (!el || typeof el.attr__href !== "string") {
          return el;
        }
        var cleaned = scrubUrl(el.attr__href);
        if (cleaned === el.attr__href) {
          return el;
        }
        var copy = {};
        for (var k in el) {
          if (Object.prototype.hasOwnProperty.call(el, k)) {
            copy[k] = el[k];
          }
        }
        copy.attr__href = cleaned;
        return copy;
      });
    }
    return event;
  }

  function withContext(props) {
    var out = { source_surface: "website" };
    if (geoCountry) {
      out.country = geoCountry;
      out.$geoip_country_code = geoCountry;
    }
    if (fromAppTrial) {
      out.from_app_trial = true;
    }
    if (props) {
      for (var key in props) {
        if (Object.prototype.hasOwnProperty.call(props, key)) {
          out[key] = props[key];
        }
      }
    }
    return out;
  }

  function capture(eventName, props) {
    if (window.posthog && typeof window.posthog.capture === "function") {
      window.posthog.capture(eventName, withContext(props));
    }
  }

  function loadPostHogStub() {
    if (window.posthog && window.posthog.__SV) {
      return;
    }
    var posthog = (window.posthog = window.posthog || []);
    if (posthog.__SV) {
      return;
    }
    posthog._i = [];
    posthog.init = function (key, config, name) {
      function stub(target, method) {
        target[method] = function () {
          target.push([method].concat(Array.prototype.slice.call(arguments, 0)));
        };
      }
      var target = posthog;
      if (typeof name !== "undefined") {
        target = posthog[name] = [];
      } else {
        name = "posthog";
      }
      target.people = target.people || [];
      target.toString = function (short) {
        var str = "posthog";
        if (name !== "posthog") {
          str += "." + name;
        }
        if (!short) {
          str += " (stub)";
        }
        return str;
      };
      var methods = [
        "capture",
        "register",
        "unregister",
        "opt_in_capturing",
        "opt_out_capturing",
        "has_opted_in_capturing",
        "has_opted_out_capturing",
        "reset",
      ];
      for (var i = 0; i < methods.length; i++) {
        stub(target, methods[i]);
      }
      posthog._i.push([key, config, name]);
    };
    posthog.__SV = 1.2;

    var script = document.createElement("script");
    script.type = "text/javascript";
    script.crossOrigin = "anonymous";
    script.async = true;
    script.src = PROXY_BASE + "/static/array.js";
    var first = document.getElementsByTagName("script")[0];
    if (first && first.parentNode) {
      first.parentNode.insertBefore(script, first);
    } else {
      document.head.appendChild(script);
    }
  }

  function fetchCountryWithTimeout(timeoutMs) {
    if (typeof fetch !== "function") {
      return Promise.resolve(null);
    }
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = null;
    if (controller) {
      timer = setTimeout(function () {
        controller.abort();
      }, timeoutMs);
    }
    return fetch(PROXY_BASE + "/geo", {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      signal: controller ? controller.signal : undefined,
    })
      .then(function (res) {
        if (!res.ok) {
          return null;
        }
        return res.json();
      })
      .then(function (data) {
        if (data && typeof data.country === "string" && /^[A-Z]{2}$/.test(data.country)) {
          return data.country;
        }
        return null;
      })
      .catch(function () {
        return null;
      })
      .finally(function () {
        if (timer !== null) {
          clearTimeout(timer);
        }
      });
  }

  function wirePageInteractions() {
    var downloadLinks = document.querySelectorAll("a[data-analytics-download]");
    for (var i = 0; i < downloadLinks.length; i++) {
      downloadLinks[i].addEventListener("click", function (event) {
        var el = event.currentTarget;
        capture("download_clicked", {
          placement: el.getAttribute("data-analytics-download") || "unknown",
          version: el.getAttribute("data-analytics-version") || "unknown",
        });
      });
    }

    var buyLinks = document.querySelectorAll("a[data-analytics-buy]");
    for (var j = 0; j < buyLinks.length; j++) {
      buyLinks[j].addEventListener("click", function (event) {
        var el = event.currentTarget;
        capture("buy_clicked", {
          placement: el.getAttribute("data-analytics-buy") || "pricing",
        });
      });
    }

    var themeInputs = document.querySelectorAll('input[name="portside-theme"]');
    for (var k = 0; k < themeInputs.length; k++) {
      themeInputs[k].addEventListener("change", function (event) {
        var el = event.currentTarget;
        if (!el.checked) {
          return;
        }
        var theme = el.id === "theme-dark" ? "dark" : "light";
        capture("theme_preview_toggled", { theme: theme });
      });
    }

    var faqItems = document.querySelectorAll(".faq details");
    for (var m = 0; m < faqItems.length; m++) {
      faqItems[m].addEventListener("toggle", function (event) {
        var details = event.currentTarget;
        if (!details.open) {
          return;
        }
        var summary = details.querySelector("summary");
        var question = summary ? summary.textContent.trim() : "unknown";
        capture("faq_opened", { question: question });
      });
    }

    var navLinks = document.querySelectorAll(".topnav a:not([data-analytics-download]), .footer-links a");
    for (var n = 0; n < navLinks.length; n++) {
      navLinks[n].addEventListener("click", function (event) {
        var el = event.currentTarget;
        capture("nav_clicked", {
          label: el.textContent.trim(),
          target: el.getAttribute("href") || "",
        });
      });
    }
  }

  function observeSections() {
    if (typeof IntersectionObserver !== "function") {
      return;
    }
    var seenSections = {};
    var sections = document.querySelectorAll("section[id], section[data-section]");
    var observer = new IntersectionObserver(
      function (entries) {
        for (var s = 0; s < entries.length; s++) {
          var entry = entries[s];
          if (!entry.isIntersecting) {
            continue;
          }
          var viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
          var visibleEnough =
            entry.intersectionRatio >= 0.35 ||
            (viewportHeight > 0 && entry.intersectionRect.height >= viewportHeight * 0.5);
          if (!visibleEnough) {
            continue;
          }
          var sectionName =
            entry.target.getAttribute("data-section") || entry.target.getAttribute("id");
          if (!sectionName || seenSections[sectionName]) {
            continue;
          }
          seenSections[sectionName] = true;
          capture("section_viewed", { section: sectionName });
          observer.unobserve(entry.target);
        }
      },
      { threshold: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.35] }
    );
    for (var p = 0; p < sections.length; p++) {
      observer.observe(sections[p]);
    }
  }

  function start() {
    wireBuyAttribution();
    loadPostHogStub();

    window.posthog.init(PROJECT_KEY, {
      api_host: PROXY_BASE,
      asset_host: PROXY_BASE,
      ui_host: UI_HOST,
      cookieless_mode: "always",
      person_profiles: "never",
      capture_pageview: false,
      capture_pageleave: true,
      autocapture: true,
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_feature_flags: true,
      before_send: beforeSend,
    });

    wirePageInteractions();

    fetchCountryWithTimeout(350).then(function (country) {
      geoCountry = country;
      capture("$pageview");
      observeSections();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
