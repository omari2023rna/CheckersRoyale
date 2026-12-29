# Checkers Royale

<p align="center">
  <img src="images/logo.png" alt="Checkers Royale logo" width="180">
</p>

<p align="center">
  <strong>A modern 8×8 checkers game with flying kings, six Bot difficulty levels, and online multiplayer.</strong>
</p>

<p align="center">
  <a href="https://github.com/omari2023rna/CheckersRoyale/releases">Official Downloads</a>
  ·
  <a href="https://github.com/omari2023rna/CheckersRoyale">GitHub Repository</a>
</p>

---

## About the Game

**Checkers Royale** is an 8×8 checkers game for desktop and mobile devices. It combines classic checkers gameplay with flying kings, mandatory captures, several ways to play, and online multiplayer.

Play against a Bot, challenge another person on the same device, find an online opponent, create or join a public room, or invite a friend.

<p align="center">
  <img src="images/main-menu.png" alt="Checkers Royale main menu" width="90%">
</p>

## Game Rules

Checkers Royale uses its own clearly defined 8×8 rules:

- **Board:** 8×8 squares.
- **Regular pieces:** Move one square diagonally forward to an empty square.
- **Mandatory capture:** If a capture is available, a capture must be made.
- **First capture by a regular piece:** A regular piece may begin a capture only in a forward diagonal direction.
- **Multi-capture:** After the first capture, the same piece may continue capturing in any of the four diagonal directions. It may change direction during the capture sequence.
- **No longest-capture priority:** A player may choose any available capturing piece; the game does not require choosing the route that captures the most pieces.
- **Captured pieces:** A captured piece is removed immediately and cannot be captured again in the same sequence.
- **Flying kings:** A king can move diagonally across any number of empty squares. It can capture an opponent on a clear diagonal and land on an available empty square beyond it.
- **Promotion:** A regular piece reaching the opposite back row becomes a king. The turn ends immediately after promotion; it cannot continue capturing as a king during that same turn.
- **Draws:** A draw is declared after three repetitions of the same position (including whose turn it is), or after 80 half-moves without progress.

A player wins when the opponent has no pieces remaining or has no legal move.

## Ways to Play

### Play Against a Bot

Choose one of six Bot difficulty levels:

1. Very Easy
2. Easy
3. Medium
4. Hard
5. Extreme
6. Impossible

<p align="center">
  <img src="images/offline-mode-and-bot-difficulty.png" alt="Offline mode selection and Bot difficulty levels" width="90%">
</p>

The image above shows the play-mode selection screen, including offline play and the available Bot difficulty levels.

<p align="center">
  <img src="images/bot-gameplay.png" alt="A game in progress against a Bot" width="90%">
</p>

### Local Two-Player

Play against another person on the same device without an internet connection.

### Online Multiplayer

The online modes include:

- **Casual Match:** Find a real opponent for a friendly game.
- **Ranked Match:** Play competitive 10-minute games and earn or lose ELO rating.
- **Public Rooms:** Create a public room or join an available room.
- **Play with Friends:** Invite a friend directly.

An internet connection is required for online play.

<p align="center">
  <img src="images/online-multiplayer.png" alt="Checkers Royale online multiplayer" width="90%">
</p>

## Supported Platforms

Checkers Royale is available for the following platforms when the corresponding download file is included in the release:

| Platform | Download file | Notes |
|---|---|---|
| Windows 10/11 (x64) | Portable **.exe** | Download the file and open it to start the game. |
| Linux (x64) | **.AppImage** | Download the file, allow it to run, then open it. |
| Android | **.apk** | Download the app file and install it on your Android device. |
| macOS | **.dmg** | Open the downloaded disk image and follow the macOS instructions below. |
| iPhone / iPad | **.ipa** | An unsigned IPA cannot be installed normally. See the iPhone and iPad instructions below. |

The available download files are listed on the [official Releases page](https://github.com/omari2023rna/CheckersRoyale/releases).

## Languages

The game interface supports 10 languages:

- English
- Arabic
- Spanish
- French
- German
- Portuguese (Brazil)
- Russian
- Chinese (Simplified)
- Japanese
- Korean

English is the first-launch default. The language can be changed in the game.

<p align="center">
  <img src="images/languages.png" alt="Available game languages" width="90%">
</p>

## Settings

<p align="center">
  <img src="images/settings.png" alt="Checkers Royale settings screen" width="90%">
</p>

Open Settings in the game to view and change the available preferences.

## Download Checkers Royale

**The GitHub Releases page is the official download location:**

[Download Checkers Royale](https://github.com/omari2023rna/CheckersRoyale/releases)

1. Open the official Releases page.
2. Select the latest release.
3. Find the file that matches your device.
4. Download it, then follow the instructions for your platform below.

Only download the game from the official Checkers Royale release page or from a download mirror explicitly linked by the project owner.

## Run the Game Safely on macOS

For the safest experience, download Checkers Royale only when the macOS app is signed with an **Apple Developer ID** certificate and notarized by Apple.

1. Download the macOS **.dmg** file from the [official Checkers Royale Releases page](https://github.com/omari2023rna/CheckersRoyale/releases).
2. Open the downloaded **.dmg** file.
3. Drag **Checkers Royale** into the Applications folder if the window provides that option.
4. Open Applications and launch **Checkers Royale**.
5. If macOS displays a security message, check that the app is identified as signed by the expected developer and notarized by Apple before continuing.

**Important:** The currently listed macOS file may use an ad-hoc signature and may not be notarized. An ad-hoc signature is not an Apple Developer ID signature. You cannot turn it into a Developer ID-signed and notarized app by signing it with your own personal certificate. If macOS cannot verify the app, do not disable Gatekeeper, remove quarantine protections, or use Terminal commands to bypass the warning. Wait for an officially Developer ID-signed and Apple-notarized Checkers Royale release.

Apple's guidance:
- [Distribute apps outside the Mac App Store](https://help.apple.com/xcode/mac/current/en.lproj/dev033e997ca.html)
- [Notarize macOS software](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
- [Safely open apps on your Mac](https://support.apple.com/en-us/102445)

## Run the Game Safely on iPhone and iPad

The **.ipa** file currently listed for iPhone and iPad is unsigned. The safest way to install Checkers Royale is through an Apple-approved distribution method.

1. Open the [official Checkers Royale Releases page](https://github.com/omari2023rna/CheckersRoyale/releases) and check whether an official signed iOS release is available.
2. If Checkers Royale is offered through **TestFlight**, open the invitation link provided by the game publisher on your iPhone or iPad.
3. Install **TestFlight** from the App Store if prompted.
4. Open the invitation in TestFlight, review the app details, and tap **Accept** or **Install**.
5. Once installation is complete, open Checkers Royale from your Home Screen.

If the game is officially available on the **App Store**, install it directly from its App Store listing instead.

**Important:** An unsigned IPA cannot be installed normally. A paid Apple Developer membership by itself does not make an arbitrary unsigned IPA trusted or ready for installation. Ad Hoc distribution is limited to devices registered by the app's developer; TestFlight and App Store distribution must be prepared and submitted by the developer. Do not give your Apple Account password to third-party signing websites or install profiles and certificates from unknown providers. If no official signed iOS release or TestFlight invitation is available, wait for one rather than bypassing Apple's protections.

Apple's guidance:
- [Distribute apps for beta testing and releases](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases/)
- [Apple Developer Program](https://developer.apple.com/programs/)
- [Apple Platform Distribution](https://developer.apple.com/documentation/technologyoverviews/distribution)

## Other Game Distribution Platforms

These services are alternative places where players can discover and download games. A Checkers Royale page will be listed here only after it has been published and verified.

| Platform | Official website | What it offers |
|---|---|---|
| itch.io | [itch.io](https://itch.io) | Independent games and game downloads |
| Game Jolt | [gamejolt.com](https://gamejolt.com) | Game pages, community features, and downloads |
| Uptodown | [uptodown.com](https://www.uptodown.com) | App discovery and downloads |
| SourceForge | [sourceforge.net](https://sourceforge.net) | Software project pages and downloads |

---

## Additional Download Mirrors

GitHub Releases is the primary official download source for Checkers Royale. Additional mirrors may be provided to give players another way to download the same release files.

| Mirror | Website | Notes |
|---|---|---|
| MediaFire | [mediafire.com](https://www.mediafire.com) | An additional file-hosting download mirror. A direct Checkers Royale download link will be added after the release files have been uploaded and verified. |

Always check that a mirror links to the intended Checkers Royale version. Avoid files shared by unknown accounts or websites.

---

**Checkers Royale 2.0**  
© 2026 Checkers Royale
