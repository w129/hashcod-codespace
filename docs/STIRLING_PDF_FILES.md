# Stirling PDF Core in Files

> **2026-12-02:** at the owner's request the Stirling PDF ring above Files was removed from the start screen; Files keeps its panel. `StirlingRing.jsx` stays for `center-empty-state-build/tests/test_pdf_launch.py` and the PDF Launch backend.

Hashcod hosts the original browser editor in `core` mode from Stirling PDF v3.5.0, commit `588b7992061b52f88c4c0b9ab3509f72b9c43111`. The build verifies the upstream archive, excludes engine, proprietary, desktop, cloud, SaaS and processor source directories before compiling, and retains upstream license and third-party notices. Only the static output is shipped.

The launcher sits between the tortoise and Files. It opens `https://apps.p.hashcodcodespace.dev/` on the already reserved apps project hostname. Caddy serves only the static editor and fixed configuration responses from a dedicated root. The app has no processing backend, no platform cookies or PHP routes on this host, and its frame ancestor policy is limited to Hashcod and the desktop loopback. The parent uses a sandboxed credentialless iframe to isolate browser document storage. Chromium browsers supporting credentialless are required; non-supporting browsers display a compatibility message.

The native **Save PDF**, **Save changes to all files** and viewer **Save Changes** actions publish the PDF bytes to Hashcod as well as updating the editor's internal version. The normal PDF download flow also uses the bridge. The parent checks the exact origin, mounted iframe, filename, PDF signature and size (25 MiB) and calls FileVault's existing `saveFiles`; success is acknowledged after the existing upload completes. Other file types preserve the editor's normal download behavior. The underlying Files account and protection prompts remain the source of truth.

Available features are the browser-based PDF viewer, page editor and text editor. Server-only processing (OCR, compression, conversion, etc.) is disabled; the bundled PDFium and public fonts are served locally. The editor is available online from hosted Codespace and its Chromium desktop distribution.

Local verification: the MIT core compiled with restricted directories absent. Chromium with a credentialless sandboxed cross-origin frame opened and saved real PDFs: a four-page rotation, an edited text run, and a highlight annotation; the receiving parent acknowledged those bytes and pypdf confirmed the content. FileVault's storage workflow was simulated in these browser tests. The production upload and Windows installer require account/device verification.

## UI evaluation

Screened 100 projects through the [Awesome React Components index](https://github.com/brillout/awesome-react-components) by component category and documented pattern. These are design references. No third-party source from the index was copied into the feature. The ring uses scoped CSS, the existing Radix Dialog, and the icon from the Stirling release.

### Menu (5)

Radial placement and a single focusable control.

- [hamburger-react](https://github.com/luukdv/hamburger-react)
- [react-burger-menu](https://github.com/negomi/react-burger-menu)
- [react-offcanvas](https://github.com/vutran/react-offcanvas)
- [react-planet](https://github.com/innFactory/react-planet)
- [mantine-contextmenu](https://github.com/icflorescu/mantine-contextmenu)

### Carousel (9)

Future slots and swipe navigation; one tool needs neither.

- [@egjs/react-flicking](https://github.com/naver/egjs-flicking/blob/master/packages/react-flicking/)
- [react-awesome-slider](https://github.com/rcaferati/react-awesome-slider)
- [pure-react-carousel](https://github.com/express-labs/pure-react-carousel)
- [react-id-swiper](https://github.com/kidjp85/react-id-swiper)
- [react-instagram-zoom-slider](https://github.com/skozer/react-instagram-zoom-slider)
- [react-responsive-carousel](https://github.com/leandrowd/react-responsive-carousel)
- [react-slick](https://github.com/akiran/react-slick)
- [keen-slider](https://github.com/rcbyr/keen-slider)
- [swiper](https://github.com/nolimits4web/Swiper)

### UI Layout (12)

Grid centering, negative overlap, and stacking.

- [autoresponsive-react](https://github.com/xudafeng/autoresponsive-react)
- [hedron](https://github.com/JSBros/hedron)
- [m-react-splitters](https://github.com/martinnov92/React-Splitters)
- [muuri-react](https://github.com/Paol-imi/muuri-react)
- [react-grid-layout](https://github.com/STRML/react-grid-layout)
- [react-layman](https://github.com/Jeshwin/react-layman)
- [react-masonry-component](https://github.com/eiriklv/react-masonry-component)
- [react-reflex](https://github.com/leefsmp/Re-Flex)
- [react-spaces](https://github.com/aeagle/react-spaces)
- [react-stonecutter](https://github.com/dantrain/react-stonecutter)
- [react-colrow](https://github.com/phphe/react-colrow)
- [react-schematic](https://github.com/umeshmk/react-schematic)

### UI Animation (20)

Hover/press feedback; static geometry avoids motion dependency.

- [data-driven-motion](https://github.com/tkh44/data-driven-motion)
- [react-animatable](https://github.com/inokawa/react-animatable)
- [react-anime](https://github.com/stelatech/react-anime)
- [react-flip-move](https://github.com/joshwcomeau/react-flip-move)
- [react-gsap-enhancer](https://github.com/azazdeaz/react-gsap-enhancer)
- [react-tsparticles](https://github.com/matteobruni/tsparticles/blob/master/components/react/README.md)
- [react-motion](https://github.com/chenglou/react-motion)
- [react-mt-svg-lines](https://github.com/moarwick/react-mt-svg-lines)
- [react-router-transition](https://github.com/maisano/react-router-transition)
- [react-spring](https://github.com/react-spring/react-spring)
- [react-ts-typewriter](https://github.com/gerardmarquinarubio/ReactTypewriter)
- [framer-motion](https://github.com/framer/motion)
- [react-spark-scroll](https://github.com/gilbox/react-spark-scroll)
- [react-track](https://github.com/gilbox/react-track)
- [react-transitive-number](https://github.com/Lapple/react-transitive-number)
- [react-web-animation](https://github.com/bringking/react-web-animation)
- [auto-size-transition](https://github.com/DualWield/auto-size-transition)
- [react-particles-bg](https://github.com/lindelof/particles-bg)
- [gooey-react](https://github.com/luukdv/gooey-react)
- [react-voodoo](https://github.com/react-voodoo/react-voodoo)

### Responsive (28)

Responsive controls, focus and dialogs; Radix is already bundled.

- [ant-design](https://github.com/ant-design/ant-design)
- [atlaskit](https://atlaskit.atlassian.com/packages)
- [base web](https://baseweb.design)
- [carbon](https://github.com/carbon-design-system/carbon)
- [cdbreact](https://github.com/Devwares-Team/cdbreact)
- [chakra-ui](https://github.com/chakra-ui/chakra-ui)
- [ChatUI](https://github.com/alibaba/ChatUI)
- [CoreUI for React](https://github.com/coreui/coreui-react)
- [evergreen](https://github.com/segmentio/evergreen)
- [fluentui](https://github.com/microsoft/fluentui)
- [gestalt](https://github.com/pinterest/gestalt)
- [grommet](https://github.com/grommet/grommet)
- [kokonut-ui](https://github.com/kokonut-labs/kokonutui)
- [Mantine](https://github.com/mantinedev/mantine)
- [orbit](https://github.com/kiwicom/orbit)
- [flowbite-react](https://github.com/themesberg/flowbite-react)
- [primereact](https://github.com/primefaces/primereact)
- [radix-ui](https://www.radix-ui.com/)
- [react-bootstrap](https://github.com/react-bootstrap/react-bootstrap)
- [react-foundation](https://github.com/digiaonline/react-foundation)
- [reakit](https://github.com/ariakit/ariakit)
- [searchkit](https://github.com/searchkit/searchkit)
- [semantic-ui-react](https://github.com/Semantic-Org/Semantic-UI-React)
- [semi-design](https://github.com/DouyinFE/semi-design)
- [shadcn/ui](https://github.com/shadcn-ui/ui)
- [shineout](https://github.com/sheinsight/shineout)
- [Tremor](https://github.com/tremorlabs/tremor-raw)
- [untitled-ui-react](https://github.com/untitleduico/react)

### Component Collections (10)

Preserve the existing Files appearance and application tokens.

- [blueprint](https://github.com/palantir/blueprint)
- [dataminr-react-components](https://github.com/dataminr/react-components)
- [shards-react](https://github.com/DesignRevision/shards-react)
- [aframe-react](https://github.com/ngokevin/aframe-react)
- [react-admin](https://github.com/marmelab/react-admin)
- [refine](https://github.com/pankod/refine)
- [matrix-card](https://github.com/MehmetKaplan/matrix-card)
- [rsuite](https://github.com/rsuite/rsuite)
- [lens-ui](https://github.com/luciancaetano/lens-ui)
- [Tailwindadmin](https://github.com/Tailwind-Admin/free-tailwind-admin-dashboard-template)

### Mobile (3)

44 px target and an edge-to-edge sheet.

- [antd-mobile](https://github.com/ant-design/ant-design-mobile)
- [Ionic React](https://ionicframework.com/blog/announcing-ionic-react/)
- [OnsenUI](https://github.com/OnsenUI/OnsenUI/)

### Buttons (2)

Single icon action, title, focus ring.

- [react-awesome-button](https://github.com/rcaferati/react-awesome-button)
- [reactive-button](https://github.com/arifszn/reactive-button)

### Tooltip (1)

Accessible label and native title for one action.

- [react-tooltip](https://github.com/wwayne/react-tooltip)

### Overlay (6)

An editor panel with focus restoration and an independent Files prompt.

- [react-aria-modal](https://github.com/davidtheclark/react-aria-modal)
- [react-modal](https://github.com/reactjs/react-modal)
- [@paratco/async-modal](https://github.com/Paratco/async-modal)
- [reoverlay](https://github.com/hiradary/reoverlay)
- [sweetalert2](https://github.com/sweetalert2/sweetalert2)
- [sweetalert2-react-content](https://github.com/sweetalert2/sweetalert2-react-content)

### UI Navigation (2)

No page transitions during editing.

- [react-scroll](https://github.com/fisshy/react-scroll)
- [react-swipeable-views](https://github.com/oliviertassinari/react-swipeable-views)

### Icons (2)

Use the upstream Stirling artwork instead of a generic PDF glyph.

- [iconify-react](https://github.com/iconify/iconify-react)
- [react-icons](https://github.com/gorangajic/react-icons)

