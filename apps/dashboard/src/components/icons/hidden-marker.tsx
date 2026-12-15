import { SVGProps } from 'react';

/** Marks a value Novu hides, such as a sensitive payload field. */
export function HiddenMarkerIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      <path
        d="M4.33773 0.970375L11.7618 8.39492L11.0194 9.13727L9.01233 7.13072L8.575 7.7875V12.25H5.425V7.7875L2.8 3.85H2.275V2.8H4.68213L3.59538 1.71273L4.33773 0.970375ZM5.73213 3.85H4.0621L6.475 7.46935V11.2H7.525V7.46935L8.2558 6.37367L5.73213 3.85ZM11.725 2.8V3.85H11.2L10.1946 5.3578L9.43758 4.60022L9.9379 3.85H8.68683L7.63683 2.8H11.725Z"
        fill="currentColor"
      />
    </svg>
  );
}
