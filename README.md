# Checkers Royale

<p align="center">
  <img src="images/logo.png" alt="Checkers Royale logo" width="180">
</p>

<p align="center">
  <strong>A modern 8×8 checkers game with flying kings, six Bot difficulty levels, and online multiplayer.</strong>
</p>

<p align="center">
  <a href="https://github.com/omari2023rna/CheckersRoyale/releases">Official Releases</a>
  ·
  <a href="https://github.com/omari2023rna/CheckersRoyale">GitHub Repository</a>
</p>

---

## About the Game

**Checkers Royale** is an 8×8 checkers game for desktop and mobile platforms. It combines classic checkers gameplay with flying kings, mandatory captures, several ways to play, and an online multiplayer experience.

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

The project build workflow targets these platforms:

| Platform | Build format | Notes |
|---|---|---|
| Windows 10/11 (x64) | Portable **.exe** | Desktop build |
| Linux (x64) | **.AppImage** | Desktop build |
| Android | **.apk** | Android package |
| macOS | **.dmg** | Ad-hoc signed build; see the macOS notes below |
| iPhone / iPad | **.ipa** | Unsigned build; signing is required before installation |

Availability of a platform build depends on the assets attached to the corresponding release.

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

## Download Checkers Royale

**The GitHub Releases page is the official download location:**

[https://github.com/omari2023rna/CheckersRoyale/releases](https://github.com/omari2023rna/CheckersRoyale/releases)

Open the latest release and choose the file for your platform. Only download builds attached to the official Checkers Royale release page or to a mirror explicitly linked by the project owner.

## macOS: Opening the DMG Safely

The current automated macOS build uses **ad-hoc code signing**. It is not the same as signing with an Apple Developer ID certificate, and it is not Apple-notarized. macOS may therefore show a security warning.

**The safest distribution for a Mac app is a Developer ID-signed and Apple-notarized build.** Apple explains this process in its official documentation:

- [Apple: Distribute outside the Mac App Store](https://help.apple.com/xcode/mac/current/en.lproj/dev033e997ca.html)
- [Apple: Notarizing macOS software before distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)

If you choose to open the current ad-hoc build, only continue if you obtained it from the official Checkers Royale release page and you are confident that the file has not been altered:

1. Open the downloaded DMG and move **Checkers Royale** to Applications if the installer window provides that option.
2. Try opening the app once.
3. If macOS blocks it, open **System Settings → Privacy & Security**.
4. Find the security message for Checkers Royale and use **Open Anyway**, if macOS offers that option.
5. Read the confirmation carefully and choose **Open** only if you still trust the exact file you downloaded.

Do **not** disable Gatekeeper globally, remove macOS security protections, or open a copy from an unknown mirror. If macOS does not offer the per-app **Open Anyway** option, do not try to bypass the protection; use a properly Developer ID-signed and notarized release instead.

See Apple's explanation: [Safely open apps on your Mac](https://support.apple.com/en-us/102445).

## iPhone and iPad: IPA Signing

The automated iOS/iPadOS workflow currently produces an **unsigned IPA**. An unsigned IPA is not ready for normal installation on an iPhone or iPad.

For a secure, Apple-supported installation, the app must be signed with a valid Apple signing identity and the appropriate provisioning/distribution profile. The supported public distribution routes are:

- **TestFlight** for beta distribution.
- **App Store** for public release.

These workflows are managed through Apple's developer distribution tools. See:

- [Apple: Distributing your app for beta testing and releases](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)
- [Apple: Joining the Apple Developer Program](https://developer.apple.com/documentation/xcode/joining-the-apple-developer-program)

Do not install an IPA that has been signed by an unknown third-party service or certificate provider. A signature alone is not proof that an app is safe; use builds and signing identities from sources you trust.

## Other Official Distribution Platforms

The following are the official websites of additional distribution and file-hosting services. These links go to the services themselves, not to a Checkers Royale listing. A platform-specific Checkers Royale page will be linked here only after it has actually been created and verified.

| Platform | Official website | Purpose |
|---|---|---|
| itch.io | [itch.io](https://itch.io) | Independent games and downloadable builds |
| Game Jolt | [gamejolt.com](https://gamejolt.com) | Game pages, community, and downloadable builds |
| Uptodown | [uptodown.dev](https://www.uptodown.dev) | Developer portal for app publishing |
| SourceForge | [sourceforge.net](https://sourceforge.net) | Software project hosting and file downloads |
| MediaFire | [mediafire.com](https://www.mediafire.com) | Additional file hosting and direct download links |

GitHub Releases remains the primary official download source. Any MediaFire or other mirror link should be published here only after the corresponding Checkers Royale files have been uploaded and checked.

---

**Checkers Royale 2.0**  
© 2026 Checkers Royale
