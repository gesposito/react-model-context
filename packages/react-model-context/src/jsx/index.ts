// Declarative WebMCP forms in React (a Chrome-only progressive enhancement):
// the `toolname` family of attributes typed on the intrinsic elements.
// Importing this entry is enough for the attribute types.

declare module "react" {
  interface FormHTMLAttributes<T> {
    /** Registers the form as a WebMCP tool in Chrome; `[A-Za-z0-9_.-]{1,128}`. */
    toolname?: string;
    tooltitle?: string;
    /** What the tool does; the field labels and `toolparamdescription`s describe the parameters. */
    tooldescription?: string;
    /** Present (`""`) when the agent may submit the form itself; absent when the human keeps the final click. */
    toolautosubmit?: "";
  }
  interface InputHTMLAttributes<T> {
    toolparamtitle?: string;
    /** Describes this field as a parameter of the enclosing `toolname` form. */
    toolparamdescription?: string;
  }
  interface SelectHTMLAttributes<T> {
    toolparamtitle?: string;
    toolparamdescription?: string;
  }
  interface TextareaHTMLAttributes<T> {
    toolparamtitle?: string;
    toolparamdescription?: string;
  }
}

export {};
