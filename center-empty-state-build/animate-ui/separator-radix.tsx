'use client';

import * as React from 'react';
import { Separator as SeparatorPrimitive } from 'radix-ui';
import { cn } from './utils';

type SeparatorProps = React.ComponentProps<typeof SeparatorPrimitive.Root>;

function Separator({ className, orientation = 'horizontal', decorative = true, ...props }: SeparatorProps) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn('hau-separator', `hau-separator--${orientation}`, className)}
      {...props}
    />
  );
}

export { Separator, type SeparatorProps };
