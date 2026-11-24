# Stirling PDF in Files

The launcher sits between the tortoise and Files. It opens a dedicated, sandboxed HTTPS origin so editor scripts cannot read Hashcod session data. The parent accepts messages only from the expected origin and the mounted iframe. Successful saves use the normal Files protection and upload workflow and receive an acknowledgement only after it reports success.

Deployment is pending. The official hosted Stirling editor downloads files and has no verified Files integration contract. Use a licensed, isolated instance with the official editor and apply the included patch against Stirling-PDF v3.5.0 (`588b7992061b52f88c4c0b9ab3509f72b9c43111`). The upstream engine and other modules use separate production licenses. This repository contains the integration patch and official launcher artwork, not Stirling binaries or licensed source trees.

The isolated editor origin is `https://stirling.hashcodcodespace.dev`. Its framing policy must allow the workspace origin (production or Electron loopback). Test an actual edit and Save in the licensed editor, complete the Files protection prompt, reopen the PDF from Files and verify the saved contents before production release. Browser tests exercised the compiled download adapter against a simulated Files publisher on desktop and mobile dimensions.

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

