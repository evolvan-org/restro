import { type DemoRequest, type OkResponse, okResponseSchema } from '@rms/api-contract';
import { useMutation } from '@tanstack/react-query';

import { api } from '@/lib/api';

/** Public "Book a demo" form (REST-129). The form renders its own errors, so no global toast. */
const useCreateDemoRequest = () =>
  useMutation({
    mutationFn: async (input: DemoRequest): Promise<OkResponse> => {
      const response = await api.post('/demo-requests', input, { errorDisplay: 'inline' });
      return okResponseSchema.parse(response.data);
    },
  });

export { useCreateDemoRequest };
