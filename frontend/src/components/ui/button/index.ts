import type { VariantProps } from "class-variance-authority"
import { cva } from "class-variance-authority"

export { default as Button } from "./Button.vue"

// Every size is at least 48x48px, the minimum touch target. `compact` restores the shadcn sizes: see src/style.css.
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-lg font-semibold compact:text-sm compact:font-medium transition-all disabled:pointer-events-none disabled:opacity-60 aria-disabled:opacity-60 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-5 compact:[&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-3 focus-visible:ring-offset-2 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 dark:bg-destructive/60",
        outline:
          "border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost:
          "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        "default": "min-h-12 min-w-12 px-5 py-2 has-[>svg]:px-4 compact:min-h-9 compact:min-w-9 compact:px-4 compact:py-1.5 compact:has-[>svg]:px-3",
        "xs": "min-h-12 min-w-12 gap-1 px-2 text-base has-[>svg]:px-1.5 compact:min-h-6 compact:min-w-6 compact:py-0.5 compact:text-xs",
        "sm": "min-h-12 min-w-12 gap-1.5 px-3 text-base has-[>svg]:px-2.5 compact:min-h-8 compact:min-w-8 compact:py-1",
        "lg": "min-h-14 px-6 text-xl has-[>svg]:px-5 compact:min-h-10",
        "icon": "size-12 compact:size-9",
        "icon-xs": "size-12 compact:size-6",
        "icon-sm": "size-12 compact:size-8",
        "icon-lg": "size-14 compact:size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)
export type ButtonVariants = VariantProps<typeof buttonVariants>
