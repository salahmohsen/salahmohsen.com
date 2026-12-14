# Arc components, motion, and mobile

Research date: 2026-11-04. Arc Pro is included in the plan, as the user requested. No purchase or component installation was performed.

## Use Arc as the interface foundation

The requested library is [uiarc.dev](https://uiarc.dev/). It copies source into the application rather than requiring an entire runtime UI system. Its [installation guide](https://uiarc.dev/docs/installation) specifies React 19, TypeScript, CSS modules, shared CSS tokens, and per-component dependencies. Many items use Motion and Lucide. Tailwind is not required.

The planned installation sequence is to configure the registry, add `arc-foundation` once, and add only the components used by the approved design. Keep Arc's shared tokens in one place. Adapt typography and brand tokens deliberately. Do not import the entire library.

Use framework link and image integration where applicable. Keep content queries and case-study text server rendered. Put gesture, menu, and video playback logic in focused client components. This preserves readable content without requiring the whole page to hydrate.

Arc's [license page](https://uiarc.dev/license), updated October 25, 2026, distinguishes MIT free components from Pro source. The portfolio is an end product. Preserve required notices and review the seat and repository terms when installing Pro source. This plan does not authorize republishing Pro components as a library or template.

## Component map

| Page need                        | Candidate                                                              | Selection decision                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Navigation and contact action    | [Site header](https://uiarc.dev/components/blocks/site-header)         | Use its navigation foundation with your name and a small link set. Remove irrelevant mega-menu content.                                                                              |
| Hero structure                   | [Hero section](https://uiarc.dev/components/blocks/hero-section)       | Use its layout and motion conventions. Replace all sample products, logos, metrics, and copy. Avoid a forced full-height hero on small phones.                                       |
| Inquiry form                     | [Contact section](https://uiarc.dev/components/blocks/contact-section) | Use the form variant and a real server submission handler. Its demo simulates sending without `onSubmit`.                                                                            |
| Final contact invitation         | [CTA section](https://uiarc.dev/components/blocks/cta-section)         | Repeat the same inquiry action after the work.                                                                                                                                       |
| Secondary navigation and contact | [Site footer](https://uiarc.dev/components/blocks/site-footer)         | Link the three identities later without turning the page into a portal.                                                                                                              |
| Optional gallery browsing        | [Carousel](https://uiarc.dev/components/carousel)                      | Provide visible controls and individual links. Never require swiping to discover a project.                                                                                          |
| Before-and-after comparison      | [Image compare](https://uiarc.dev/components/image-compare)            | Candidate for an evidenced redesign. Preserve two readable images as a fallback.                                                                                                     |
| Introductory type motion         | [Text reveal](https://uiarc.dev/components/text-reveal)                | Candidate for one brief introduction. Keep the semantic heading intact.                                                                                                              |
| Signature Pro interaction        | [Arc Pro catalog](https://uiarc.dev/pro)                               | Evaluate the advertised cover flow, morph navigation, or scroll-story pieces after the concept is chosen. Their exact source, API, and mobile behavior remain implementation checks. |

Pro access broadens the design choices. It is not a reason to add every effect. A Pro cover flow could be an optional visual preview above a normal selected-project list. A scroll story could explain one product workflow inside a case study. Neither should replace conventional content navigation.

The inspected [Card stack](https://uiarc.dev/components/card-stack) is a decision deck with skip, shortlist, and undo semantics. Do not use it as the main project browser. Its own documentation points to a carousel for browsing without decisions.

## Motion direction

Interpret fully animated as a coherent motion system across navigation, buttons, project media, page changes, and form states. Continuous movement everywhere would compete with the work and inquiry action.

Use Arc's [motion tokens](https://uiarc.dev/docs/motion) as the shared timing vocabulary. The guide defines fast, standard, and introductory durations and requires interrupted and reduced-motion behavior. Reuse the system rather than inventing timings in each component.

| Moment              | Intended behavior                                                                 | Reduced-motion alternative                                |
| ------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------- |
| First visit         | Brief name and project-media entrance, with readable content present immediately. | Static composition or brief opacity change.               |
| Navigation          | Clear active state and a menu that opens predictably.                             | Immediate state change, with the same focus behavior.     |
| Project card        | Gentle hover or focus response that makes the link obvious.                       | Stable card with a visible focus outline.                 |
| Case-study sections | Small one-time reveal where it helps hierarchy.                                   | Content fully visible from the start.                     |
| Feature demo        | Muted playback when visible and permitted.                                        | Poster and explicit play control.                         |
| Inquiry success     | Confirmation after the server accepts the submission.                             | Immediate readable confirmation with an announced status. |

Keep native scrolling. Avoid scroll locking, compulsory horizontal journeys, long preloaders, custom cursors as primary feedback, and sound on entry. Disable pointer-dependent effects for coarse pointers. Stop ambient work offscreen and in hidden tabs.

The [W3C pause, stop, hide guidance](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html) applies to qualifying automatically moving content lasting more than five seconds alongside other content. Give looping demos and any persistent marquee a real pause mechanism. Reduced-motion support alone does not replace that control.

## Proposed visual direction

Use a product-focused personal studio direction. Large name typography gives the brand a memorable anchor. Actual interface recordings carry the strongest visual evidence. A limited photography accent can make the site personal without confusing the developer offer.

The signature concept is a compact feature-preview composition that changes between real project moments while adjacent text identifies the project and your role. A normal list remains below it. This is a planning concept, not a chosen component or finished design.

Two alternatives remain available. An editorial case-study direction favors reading and evidence. A more expressive interaction direction favors a signature Pro animation. Compare both with the same real CILAS content before selecting the visual design in a future implementation session.

Exact colors and fonts remain open. Choosing them from genuine visual exploration is preferable to declaring an arbitrary palette before the brand direction is reviewed.

## Mobile requirements

- Plan layouts at 320, 390, 768, and 1440 CSS pixels. These are coverage targets, not tested results.
- Keep the proposition and inquiry link reachable without finishing an animation.
- Stack media and explanation in meaningful reading order.
- Show important project actions persistently, not only on hover.
- Aim for 44px touch controls. Verify spacing and reach on real devices.
- Avoid fixed-height sections that cut off copy at large text sizes.
- Reserve image and video dimensions before loading.
- Provide a mobile crop or dedicated recording when desktop UI becomes unreadable.
- Stop video outside the viewport and avoid simultaneous decoding of multiple demonstrations.
- Respect reduced motion and data-saving signals where available. Handle unsupported signals and autoplay rejection.
- Keep menu and media controls usable with keyboard, screen reader, and touch.

## Performance acceptance

Use the standard field targets from [Web Vitals](https://web.dev/articles/vitals): LCP at or below 2.5 seconds, INP at or below 200ms, and CLS at or below 0.1 at the 75th percentile. These are targets, not current measurements.

Before traffic supports field data, verify representative pages on a real phone and a stated throttled profile. Record browser, device, network, cache state, and page content. Check video bytes and decoding load as well as JavaScript.

Add route, focus, and reduced-motion checks for the actual chosen components. Arc's documented accessibility is a starting point. Customization and composition still need verification.
