# Code signing policy

HamShack's Windows files (BandWatch.exe, ClearRX.exe and BandWatch-Setup.exe) are built by GitHub Actions
from this public repository, from a tagged commit, by the workflow in
`.github/workflows/release.yml`. Nothing is built or signed on anyone's own PC.

**Not yet signed.** HamShack doesn't have a code-signing certificate yet, so releases are unsigned: Windows
shows a SmartScreen warning and Smart App Control blocks the programs until you allow them (see "Windows
warnings" in the [README](README.md)). Signing is already set up in the release workflow through
[SignPath.io](https://about.signpath.io/)'s free scheme for open-source projects; the project will be
submitted for a [SignPath Foundation](https://signpath.org/) certificate as it grows, and once that is in
place every release is signed automatically.

Only HamShack's own files would be signed. The RTL-SDR helpers that the installer carries (`rtl_tcp.exe`,
`rtlsdr.dll`, `pthreadVC2.dll`, `msvcr100.dll`) come from the osmocom rtl-sdr project and are passed on
unchanged and unsigned, so on a PC with Smart App Control on, Windows may block the RTL-SDR receiver too.

## Team roles

- Committers and reviewers: [M3vrv](https://github.com/TecSpyPie) (the repository owner)
- Approvers: [M3vrv](https://github.com/TecSpyPie)

Once signing is in place, every release is approved by hand in SignPath before it is signed.

## Privacy

HamShack runs on your own PC and sends nothing about you to the HamShack author.
It fetches public data: spots from PSK Reporter (for the grid square you choose) and
solar and space-weather data from NOAA. If you sign in to QRZ.com, your QRZ username
and password go only to QRZ.com and the password is never stored. The RTL-SDR
receiver connects only to rtl_tcp on your own PC or home network. Settings are kept
in your web browser.

This program will not transfer any information to other networked systems unless
specifically requested by the user or the person installing or operating it.
