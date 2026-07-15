/*
 * Client-side analytics — injected into the production app by the front proxy,
 * so the app's own code stays untouched (see client/README.md).
 *
 * What it does:
 *   1. loads posthog-js from the self-hosted PostHog host (autocapture: pageviews,
 *      clicks, form interactions — no per-event code needed)
 *   2. best-effort identify: reads Clerk's `__session` JWT cookie, decodes the
 *      `sub` claim (= Clerk user id) and calls posthog.identify(sub) so client
 *      events merge with the server-side (webhook) events for the same person.
 *
 * Before serving: replace __POSTHOG_KEY__ and __POSTHOG_HOST__ below.
 */
(function () {
  // --- PostHog loader (official snippet) ---
  !(function (t, e) {
    var o, n, p, r
    e.__SV ||
      ((window.posthog = e),
      (e._i = []),
      (e.init = function (i, s, a) {
        function g(t, e) {
          var o = e.split('.')
          2 == o.length && ((t = t[o[0]]), (e = o[1])), (t[e] = function () {
            t.push([e].concat(Array.prototype.slice.call(arguments, 0)))
          })
        }
        ;((p = t.createElement('script')).type = 'text/javascript'),
          (p.crossOrigin = 'anonymous'),
          (p.async = !0),
          (p.src = s.api_host.replace('.i.posthog.com', '-assets.i.posthog.com') + '/static/array.js'),
          (r = t.getElementsByTagName('script')[0]).parentNode.insertBefore(p, r)
        var u = e
        for (
          void 0 !== a ? (u = e[a] = []) : (a = 'posthog'),
            u.people = u.people || [],
            u.toString = function (t) {
              var e = 'posthog'
              return 'posthog' !== a && (e += '.' + a), t || (e += ' (stub)'), e
            },
            u.people.toString = function () {
              return u.toString(1) + '.people (stub)'
            },
            o =
              'init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagPayload isFeatureEnabled reloadFeatureFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSessionId getSurveys getActiveMatchingSurveys renderSurvey canRenderSurvey identify setPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException loadToolbar get_property getSessionProperty createPersonProfile opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing debug'.split(
                ' '
              ),
            n = 0;
          n < o.length;
          n++
        )
          g(u, o[n])
        e._i.push([i, s, a])
      }),
      (e.__SV = 1))
  })(document, window.posthog || [])

  // --- init + identify ---
  var POSTHOG_KEY = '__POSTHOG_KEY__'
  var POSTHOG_HOST = '__POSTHOG_HOST__' // e.g. https://analytics.yourcompany.com

  window.posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,
    person_profiles: 'identified_only', // don't create profiles for anonymous visitors
    capture_pageview: true,
  })

  try {
    var m = document.cookie.match(/(?:^|;\s*)__session=([^;]+)/)
    if (m) {
      var seg = m[1].split('.')[1]
      if (seg) {
        // base64url -> base64 (+padding) -> JSON
        var b64 = seg.replace(/-/g, '+').replace(/_/g, '/')
        while (b64.length % 4) b64 += '='
        var payload = JSON.parse(decodeURIComponent(escape(atob(b64))))
        if (payload && payload.sub) window.posthog.identify(payload.sub)
      }
    }
  } catch (e) {
    /* best-effort: never break the host page */
  }
})()
