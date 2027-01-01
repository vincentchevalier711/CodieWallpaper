# Codie Wallpaper 2.5.1

## Fix
- **Error at startup**: on a slow or very busy PC, the app could stop right at launch with the message "The 'screen' module can't be used before the app 'ready' event". It now waits until it is ready before following the mouse.
