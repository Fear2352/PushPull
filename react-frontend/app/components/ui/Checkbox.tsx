import { forwardRef, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

export const Checkbox = forwardRef<HTMLInputElement, Props>(function Checkbox(
  { className, ...props },
  ref,
) {
  return (
    <span className={`checkbox${className ? ` ${className}` : ""}`}>
      <input {...props} ref={ref} type="checkbox" className="checkbox-input" />
      <span className="checkbox-visual" aria-hidden="true" />
    </span>
  );
});
