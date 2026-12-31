/** @file Shared label fixture for issues and pull requests. */
import {z} from 'zod';

/** Validate the label name exposed by activity connections. */
export const labelSchema = z.object({
  /** Display name of this label. */
  name: z.string().trim().min(1)
});
