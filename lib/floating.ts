// The one surface of everything small that floats over a page: menus,
// popovers, select lists, tool bars, the actions of a message, toasts. 4px
// of padding around 40px controls, so the corner is the control's plus 4px
// and a bar of one row has the shape of a menu of one row. Nothing else
// draws its own (tokens:check); dialogs have the larger surface.
export const floatingClassName =
  "rounded-menu border border-border bg-overlay p-1 text-body text-foreground shadow-md backdrop-blur-md"
