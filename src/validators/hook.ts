import type { Context } from 'hono';

// Forme minimale d'une erreur de validation : on ne depend que de `issues`, ce qui
// rend le hook independant de la classe d'erreur exacte de Zod ($ZodError en v4).
interface ValidationIssue {
  path: PropertyKey[];
  message: string;
}

type ValidationResult =
  | { success: true }
  | { success: false; error: { issues: readonly ValidationIssue[] } };

/**
 * Hook zValidator commun a TOUTES les routes : erreurs au format standard
 * {success:false, error:{code, message}} au lieu de l'objet ZodError brut.
 * Usage : zValidator('json', schema, validationHook)
 */
export function validationHook(result: ValidationResult, c: Context): Response | undefined {
  if (result.success) return undefined;
  const issue = result.error.issues[0];
  if (issue?.path[0] === 'accept_terms') {
    return c.json(
      { success: false, error: { code: 'TERMS_NOT_ACCEPTED', message: 'Vous devez accepter les CGV.' } },
      400
    );
  }
  // String() : un segment de chemin peut etre un symbole (jointure implicite impossible)
  const field = issue ? issue.path.map(String).join('.') : '';
  return c.json(
    {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: issue ? `${field || 'body'} : ${issue.message}` : 'Requête invalide.',
      },
    },
    400
  );
}
