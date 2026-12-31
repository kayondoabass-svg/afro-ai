# Installing KEYO Studio

KEYO Studio is an early developer alpha. The installers are **not signed** with a
paid Windows or Apple certificate, so your computer will warn you the first time.
Only continue if you downloaded the file from https://afroaigroup.com/keyo-studio
or https://github.com/kayondoabass-svg/keyo-studio/releases and its SHA-256
checksum matches the published one. Keep your antivirus, SmartScreen and
Gatekeeper turned on. If you are unsure, do not open the file.

## Windows
1. Open the `setup.exe` file.
2. If you see "Windows protected your PC", choose **More info**, check the file
   name, then choose **Run anyway**. This allows this one file only.
3. KEYO Studio installs for your user account and adds Start menu and desktop
   shortcuts. Remove it from **Settings > Apps**.

## Mac
Apple chip: choose `arm64`. Intel: choose `x64`.
1. Open the `.dmg` file and drag KEYO Studio to Applications.
2. Open it once. macOS will say it cannot verify the developer.
3. Open **System Settings > Privacy & Security**, find the message about KEYO
   Studio and choose **Open Anyway**. This allows this one app only.

## Linux
Make the AppImage executable and open it:

    chmod +x KEYO-Studio-*.AppImage
    ./KEYO-Studio-*.AppImage

It needs FUSE. Some distributions, including Ubuntu 23.10 and newer, restrict
the app sandbox for AppImages, and KEYO Studio may then fail to start. Do not
disable the sandbox or system protections; please report it to us.

## First start
KEYO offers one small model (about 1 GB, Apache-2.0 licence) from Hugging Face.
It checks your free space, resumes an interrupted download and verifies the
files. You can skip this and add your own model later.

## Removing your data
Uninstalling keeps downloaded models and conversations. Delete models inside the
app first if you want the disk space back.
