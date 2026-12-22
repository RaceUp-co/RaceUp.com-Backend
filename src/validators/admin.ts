import { z } from 'zod';

export const createProjectSchema = z.object({
  user_id: z.string().min(1, 'ID utilisateur requis.').max(64),
  name: z.string().min(1, 'Le nom est requis.').max(200),
  description: z.string().max(2000).default(''),
  service_type: z.string().min(1, 'Le type de service est requis.').max(64),
  status: z
    .enum(['in_progress', 'completed', 'paused'])
    .default('in_progress'),
  start_date: z.string().min(1, 'La date de début est requise.').max(30),
  end_date: z.string().max(30).optional(),
  progress: z.number().min(0).max(100).default(0),
});

export const updateUserRoleSchema = z.object({
  role: z.enum(['user', 'admin', 'super_admin']),
});

export const pageViewSchema = z.object({
  // Chemin relatif du site uniquement (pas d'URL absolue ni de caracteres de controle)
  path: z.string().min(1).max(500).regex(/^\/[^\s\x00-\x1f]*$/),
  referrer: z.string().max(4000).transform((r) => r.slice(0, 500)).optional(), // tronque, jamais rejete
});
