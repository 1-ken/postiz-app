'use client';

import { CopilotKit } from '@copilotkit/react-core';
import { CopilotTextarea } from '@copilotkit/react-textarea';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import type { ComponentProps, ReactNode } from 'react';

export function OptionalCopilot({ children }: { children: ReactNode }) {
  const { disableAi, backendUrl } = useVariables();
  if (disableAi) return <>{children}</>;
  return (
    <CopilotKit
      credentials="include"
      runtimeUrl={backendUrl + '/copilot/chat'}
      useSingleEndpoint={true}
      showDevConsole={false}
      enableInspector={false}
    >
      {children}
    </CopilotKit>
  );
}

type TextareaProps = Pick<
  ComponentProps<'textarea'>,
  'className' | 'onChange' | 'placeholder'
> & {
  value: string;
  purpose: string;
};

export function OptionalCopilotTextarea({ purpose, ...props }: TextareaProps) {
  const { disableAi } = useVariables();
  if (disableAi) return <textarea {...props} />;
  return (
    <CopilotTextarea
      {...props}
      disableBranding
      autosuggestionsConfig={{ textareaPurpose: purpose, chatApiConfigs: {} }}
    />
  );
}
