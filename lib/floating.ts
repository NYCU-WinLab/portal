// The one surface of everything small that floats over a page: menus,
// popovers, select lists, tool bars, the actions of a message, toasts. 4px
// of padding around 40px controls, so the corner is the control's plus 4px
// and a bar of one row has the shape of a menu of one row. Nothing else
// draws its own (tokens:check); dialogs have the larger surface.
export const floatingClassName =
  "rounded-menu border border-border bg-overlay p-1 text-body text-foreground shadow-md backdrop-blur-md"

// The surface of a bar in app-shell's dock: the floating one on a phone, and
// from md up a part of the page, the full width of the window with one line
// on top.
export const dockClassName =
  "p-1 text-body text-foreground max-md:rounded-menu max-md:border max-md:bg-overlay max-md:shadow-md max-md:backdrop-blur-md md:border-t md:bg-background md:px-4 md:py-2"
