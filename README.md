# Maui

Maui styles Pi Roam’s chat, sidebar and controls. The scroll-to-bottom button sits at the right end of the Subagents bar when you scroll up.

## Install

```sh
pi-roam plugin install git:github.com/tanishqkancharla/pi-roam-maui
pi-roam apply
```

Or in Pi Roam: **Settings → Plugins → Add plugin** → `git:github.com/tanishqkancharla/pi-roam-maui`.

---

## Light & Dark

| Light | Dark |
| --- | --- |
| ![Light mode overview](screenshots/overview-light.png) | ![Dark mode overview](screenshots/overview-dark.png) |

## New Session

| Light | Dark |
| --- | --- |
| ![New session light](screenshots/home-light.png) | ![New session dark](screenshots/home-dark.png) |

## Animations

### Working & Shimmer

<img src="screenshots/working-live.gif" width="125" alt="Live working indicator and shimmer">

### Message Send

<img src="screenshots/send-live.gif" width="799" alt="Sending a message in Pi Roam">

## Details

### Sidebar & Icons

| Light | Dark |
| --- | --- |
| ![Sidebar light](screenshots/detail-sidebar-light.png) | ![Sidebar dark](screenshots/detail-sidebar-dark.png) |

### Composer & Actions Bar

![Composer and actions bar](screenshots/detail-actions-bar.png)

### Settings & Surfaces

| Light | Dark |
| --- | --- |
| ![Settings light](screenshots/settings-light.png) | ![Settings dark](screenshots/settings-dark.png) |

---

## Licenses

- Maui theme & icons: MIT (`LICENSE-Maui`)
- Commit Mono: SIL OFL 1.1 (`OFL.txt`)

## Phone composer

Installed phone layout in WebKit (simulated keyboard viewport). The draft grows above the bottom row, with Attach on the left and Send on the right.

<img src="screenshots/phone-composer.png" width="402" alt="Left-aligned phone draft with attachment on the left and Send on the right">

## Composer actions

Plugin authors can add `data-maui-dock-action` to an Elanor chip inside the transcript dock to share the built-in action sizing, icon spacing, and interaction states. This example shows a decision from the optional Coordinator plugin with fictional data.

<img src="screenshots/phone-decision.png" width="390" alt="Phone decision with a dock toggle, two web links, and wrapping reply choices">

Installed iPhone layout during simulated keyboard pan. The crop ends at the web viewport; the native accessory bar is outside it.

<img src="screenshots/phone-keyboard.png" width="402" alt="Compact composer above the simulated iPhone keyboard boundary">
