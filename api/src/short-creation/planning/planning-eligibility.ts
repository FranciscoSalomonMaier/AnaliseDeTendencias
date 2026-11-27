import { z } from 'zod';
import { graphicsText } from '../resources/graphics/graphics.schema';
import type { PlanningContext } from './planning-context';
import { editingResourceRegistry } from '../resources/editing-resource.registry';

type Definition = (typeof editingResourceRegistry)[number];
/** Uses the same explicit resource correspondence as the domain validator. No NLP,
 * style whitelist, or inference that PREFER/AVOID is a hard permission. */
export function resourceGuidance(context: PlanningContext, id: string) {
  return context.knowledge.guidance.filter((rule) =>
    context.knowledgeMapping
      .find((m) => m.guidanceId === rule.id)
      ?.resources.some((intent) => intent.resources.some((r) => r.id === id)),
  );
}
function allowedByDomain(context: PlanningContext, id: string) {
  return (
    context.capabilities.some((c) => c.id === id && c.available) &&
    !resourceGuidance(context, id).some((r) => r.level === 'FORBIDDEN')
  );
}
export function narrationEligible(context: PlanningContext) {
  return (
    context.input.narration.mode === 'WITH_NARRATION' &&
    context.input.audios.some((a) => a.role === 'NARRATION') &&
    allowedByDomain(context, 'NARRATION')
  );
}
export function timedEvidence(
  context: PlanningContext,
  kind: 'CAPTION' | 'WORD',
) {
  return narrationEligible(context)
    ? context.input.timedText.filter(
        (t) =>
          t.kind === kind &&
          t.tokens.length &&
          t.tokens.length <= (kind === 'CAPTION' ? 120 : 160) &&
          t.tokens.every(
            (token) => graphicsText.safeParse(token.text).success,
          ) &&
          context.input.audios.some(
            (a) => a.role === 'NARRATION' && a.metadata.id === t.sourceId,
          ),
      )
    : [];
}
function variants(schema: z.ZodType): z.ZodType[] {
  return schema instanceof z.ZodUnion
    ? schema.options.flatMap((s) => variants(s as z.ZodType))
    : [schema];
}
/** Restricts official parameter variants; never invents a looser replacement schema.
 * WATERMARK TEXT survives missing images; WORD_HIGHLIGHT STATIC survives missing alignment. */
export function eligibleParameterVariants(
  definition: Definition,
  context: PlanningContext,
) {
  return variants(definition.parametersSchema!).flatMap((base) => {
    if (!(base instanceof z.ZodObject)) return [base]; // Unknown prerequisite: preserve conservatively.
    const shape = base.shape;
    if (shape.assetId && !context.input.images.length) return [];
    if (
      shape.text &&
      !context.plannerContract.text.exactTexts.some(
        (t) => shape.text.safeParse(t.text).success,
      )
    )
      return [];
    if (
      definition.id === 'STYLED_TEXT' &&
      !context.plannerContract.text.exactTexts.some(
        (t) => graphicsText.safeParse(t.text).success,
      )
    )
      return [];
    if (
      definition.id === 'CAPTIONS' &&
      !timedEvidence(context, 'CAPTION').length
    )
      return [];
    if (definition.id === 'WORD_HIGHLIGHT') {
      // STATIC and SYNC have independent evidence requirements. Preserve unknown
      // static segmentation choices; only exclude when no authorized text exists.
      const staticPossible = context.plannerContract.text.exactTexts.some(
        (t) => t.text.length > 0,
      );
      const syncPossible = timedEvidence(context, 'WORD').length > 0;
      if (!staticPossible && !syncPossible) return [];
      if (!syncPossible)
        return [base.safeExtend({ mode: z.literal('STATIC') })];
      if (!staticPossible)
        return [base.safeExtend({ mode: z.literal('SYNC') })];
    }
    return [base];
  });
}
export function planningResourceInventory(context: PlanningContext) {
  return editingResourceRegistry.map((definition) => {
    const id = definition.id;
    const rules = resourceGuidance(context, id);
    const reasons: string[] = [],
      prerequisites: string[] =
        definition.category === 'AUDIO'
          ? []
          : ['Vídeos autorizados, aliases declarados e composição válida'];
    if (!context.capabilities.some((c) => c.id === id && c.available))
      reasons.push('TECHNICALLY_UNAVAILABLE');
    if (rules.some((r) => r.level === 'FORBIDDEN'))
      reasons.push('FORBIDDEN_RESOURCE');
    if (id === 'NARRATION') {
      prerequisites.push('WITH_NARRATION e fonte NARRATION autorizada');
      if (!narrationEligible(context)) reasons.push('NARRATION_UNAVAILABLE');
    }
    if (id === 'ORIGINAL_AUDIO') {
      prerequisites.push('Vídeo autorizado com áudio');
      if (!context.input.videos.some((v) => v.hasAudio))
        reasons.push('ORIGINAL_AUDIO_UNAVAILABLE');
    }
    if (id === 'BACKGROUND_MUSIC') {
      prerequisites.push('Fonte MUSIC ou AMBIENCE autorizada');
      if (
        !context.input.audios.some((a) =>
          ['MUSIC', 'AMBIENCE'].includes(a.role),
        )
      )
        reasons.push('MUSIC_SOURCE_MISSING');
    }
    if (id === 'SOUND_EFFECT') {
      prerequisites.push('Fonte EFFECT autorizada');
      if (!context.input.audios.some((a) => a.role === 'EFFECT'))
        reasons.push('EFFECT_SOURCE_MISSING');
    }
    if (['RANKING_PANEL', 'RANKING_REVEAL'].includes(id)) {
      prerequisites.push('Ranking fornecido e validado');
      if (!context.input.ranking) reasons.push('RANKING_MISSING');
      if (id === 'RANKING_REVEAL' && !allowedByDomain(context, 'RANKING_PANEL'))
        reasons.push('RANKING_PANEL_UNAVAILABLE');
    }
    if (['IMAGE_OVERLAY', 'LOGO'].includes(id))
      prerequisites.push('Imagem autorizada');
    if (id === 'WATERMARK')
      prerequisites.push(
        'TEXT: texto exato autorizado; IMAGE: imagem autorizada',
      );
    if (id === 'CAPTIONS')
      prerequisites.push('Timestamps CAPTION de voz NARRATION autorizada');
    if (id === 'WORD_HIGHLIGHT')
      prerequisites.push(
        'STATIC: texto autorizado; SYNC: timestamps WORD e voz NARRATION',
      );
    // Audio transforms also accept original video audio; never require an external music file.
    if (
      definition.category === 'AUDIO' &&
      ![
        'ORIGINAL_AUDIO',
        'BACKGROUND_MUSIC',
        'SOUND_EFFECT',
        'NARRATION',
      ].includes(id)
    ) {
      prerequisites.push('Faixa de áudio elegível, inclusive áudio original');
      const source =
        (context.input.videos.some((v) => v.hasAudio) &&
          allowedByDomain(context, 'ORIGINAL_AUDIO')) ||
        (context.input.audios.some((a) =>
          ['MUSIC', 'AMBIENCE'].includes(a.role),
        ) &&
          allowedByDomain(context, 'BACKGROUND_MUSIC')) ||
        (context.input.audios.some((a) => a.role === 'EFFECT') &&
          allowedByDomain(context, 'SOUND_EFFECT')) ||
        narrationEligible(context);
      if (!source) reasons.push('AUDIO_TRACK_UNAVAILABLE');
    }
    const parameters = eligibleParameterVariants(definition, context);
    if (!parameters.length) reasons.push('PARAMETER_PREREQUISITE_MISSING');
    const eligible = !reasons.length;
    const preferences = Object.fromEntries(
      context.preferenceMapping
        .filter((p) => p.resources.some((r) => r.id === id))
        .map((p) => [
          p.preference,
          context.input.editorialPreferences.resources[
            p.preference as keyof typeof context.input.editorialPreferences.resources
          ],
        ]),
    );
    // REQUIRED here means an option in a mandatory resource group, not every mapped resource.
    const editorial =
      id === 'CUT' ||
      (id === 'NARRATION' && context.input.narration.mode === 'WITH_NARRATION')
        ? 'REQUIRED'
        : rules.some((r) => r.level === 'REQUIRED')
          ? 'REQUIRED_OPTION'
          : rules.some((r) => r.level === 'RECOMMENDED')
            ? 'RECOMMENDED'
            : rules.some((r) => r.level === 'DISCOURAGED') ||
                Object.values(preferences).includes('AVOID')
              ? 'PERMITTED_DISCOURAGED'
              : 'PERMITTED';
    return {
      id,
      category: definition.category,
      eligible,
      editorial,
      guidanceLevels: [...new Set(rules.map((r) => r.level))],
      preferences,
      reasons,
      prerequisites,
      variants: parameters.map((p) =>
        p instanceof z.ZodObject
          ? Object.fromEntries(
              ['kind', 'mode']
                .filter((k) => p.shape[k])
                .map((k) => [k, z.toJSONSchema(p.shape[k], { io: 'input' })]),
            )
          : {},
      ),
    };
  });
}
