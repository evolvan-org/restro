import {
  type DemoRequest,
  type DemoRequestResponse,
  demoRequestResponseSchema,
} from '@rms/api-contract';
import { useMutation } from '@tanstack/react-query';

import { api } from '@/lib/api';

/** Public "Book a demo" form (REST-129). The form renders its own errors, so no global toast. */
const useCreateDemoRequest = () =>
  useMutation({
    mutationFn: async (input: DemoRequest): Promise<DemoRequestResponse> => {
      const response = await api.post('/demo-requests', input, { errorDisplay: 'inline' });
      return demoRequestResponseSchema.parse(response.data);
    },
  });

export { useCreateDemoRequest };
