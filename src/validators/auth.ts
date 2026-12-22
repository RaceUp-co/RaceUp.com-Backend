import { z } from 'zod';

// Bornes de taille sur TOUS les champs texte : un champ non borne laisse un client
// envoyer des megaoctets (cout memoire/CPU, PBKDF2 sur un mot de passe geant...).

// Email : normalise AVANT la verification de format (espaces copies-colles, majuscules).
export const emailRule = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email invalide.')
  .email('Email invalide.');

// Mot de passe saisi a la connexion / en confirmation : meme borne que la creation.
const passwordInput = (requiredMessage: string) =>
  z.string().min(1, requiredMessage).max(128, 'Mot de passe invalide.');

// Date de naissance optionnelle, format du champ <input type="date"> (AAAA-MM-JJ).
const birthDateRule = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date de naissance invalide.')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Date de naissance invalide.');

// Anti-robots : champ invisible pour un humain (doit rester vide) + jeton Turnstile.
export const honeypotRule = z.string().max(200).optional();
export const turnstileRule = z.string().max(2048).optional();

// Regle de robustesse du mot de passe, partagee par l'inscription, la reinitialisation
// et le changement de mot de passe : une seule definition a maintenir.
const passwordRule = z
  .string()
  .min(8, 'Le mot de passe doit contenir au moins 8 caractères.')
  .max(128, 'Le mot de passe ne peut pas dépasser 128 caractères.')
  .regex(/[A-Z]/, 'Le mot de passe doit contenir au moins une majuscule.')
  .regex(/[a-z]/, 'Le mot de passe doit contenir au moins une minuscule.')
  .regex(/[0-9]/, 'Le mot de passe doit contenir au moins un chiffre.');

const usernameRule = z
  .string()
  .min(3, "Le nom d'utilisateur doit contenir au moins 3 caractères.")
  .max(30, "Le nom d'utilisateur ne peut pas dépasser 30 caractères.")
  .regex(/^[a-zA-Z0-9_-]+$/, "Le nom d'utilisateur ne peut contenir que des lettres, chiffres, tirets et underscores.");

export const registerSchema = z.object({
  email: emailRule,
  password: passwordRule,
  username: usernameRule,
  first_name: z
    .string()
    .trim()
    .min(1, 'Le prénom est requis.')
    .max(50, 'Le prénom ne peut pas dépasser 50 caractères.'),
  last_name: z
    .string()
    .trim()
    .min(1, 'Le nom est requis.')
    .max(50, 'Le nom ne peut pas dépasser 50 caractères.'),
  birth_date: birthDateRule.optional(),
  website: honeypotRule,
  turnstile_token: turnstileRule,
});

export const loginSchema = z.object({
  email: emailRule,
  password: passwordInput('Le mot de passe est requis.'),
});

// Refresh token : 64 octets aleatoires en hexadecimal (services/token.ts)
export const refreshSchema = z.object({
  refresh_token: z.string().regex(/^[0-9a-f]{128}$/, 'Refresh token invalide.'),
});

export const deleteAccountSchema = z.object({
  password: passwordInput('Le mot de passe est requis pour confirmer la suppression.'),
});

export const googleAuthSchema = z.object({
  access_token: z.string().min(1, 'Le token Google est requis.').max(4096),
});

export const appleAuthSchema = z.object({
  id_token: z.string().min(1, 'Le token Apple est requis.').max(8192),
  first_name: z.string().trim().max(50).optional(),
  last_name: z.string().trim().max(50).optional(),
});

// ---------- Verification d'email, mot de passe oublie, parametres du compte ----------

// Jeton email : 32 octets en hexadecimal (cf. services/email-token.ts)
const emailTokenRule = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'Lien invalide ou expiré.');

const langRule = z.enum(['fr', 'en']).optional();

export const forgotPasswordSchema = z.object({
  email: emailRule,
  lang: langRule,
});

export const resetPasswordSchema = z.object({
  token: emailTokenRule,
  password: passwordRule,
});

export const verifyEmailSchema = z.object({
  token: emailTokenRule,
});

export const resendVerificationSchema = z.object({
  lang: langRule,
});

export const changePasswordSchema = z.object({
  current_password: passwordInput('Le mot de passe actuel est requis.'),
  new_password: passwordRule,
});

export const changeEmailSchema = z.object({
  new_email: emailRule,
  // Confirmation par mot de passe : changer l'adresse de connexion revient a prendre
  // le controle du compte, on ne se contente pas d'un access token valide.
  password: passwordInput('Le mot de passe est requis.'),
  lang: langRule,
});

export const confirmEmailChangeSchema = z.object({
  token: emailTokenRule,
});

export const updateProfileSchema = z
  .object({
    first_name: z.string().trim().min(1, 'Le prénom est requis.').max(50).optional(),
    last_name: z.string().trim().min(1, 'Le nom est requis.').max(50).optional(),
    username: usernameRule.optional(),
    birth_date: birthDateRule.nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: 'Aucun champ à modifier.' });
