import { jsonResponse, readJsonBody } from "../lib/http.js";
import {
  createPeriod,
  insertAuditLog,
  listPeriods,
  setActivePeriod,
  setPeriodLocked,
  softDeletePeriod,
  updatePeriod,
} from "../db/tenantRepo.js";
import {
  authenticateTenantUser,
  requireActiveSubscription,
  requireTenantAdmin,
  resolveTenant,
} from "./tenantAuth.js";

const PERIOD_KEY_ALIASES = Object.freeze({
  yearLabel: "year_label",
  academicYear: "academic_year",
  pkkmMode: "pkkm_mode",
  cityDateDefault: "city_date_default",
  madrasahNameSnapshot: "madrasah_name_snapshot",
  levelSnapshot: "level_snapshot",
  npsnSnapshot: "npsn_snapshot",
  nsmSnapshot: "nsm_snapshot",
  headmasterNameSnapshot: "headmaster_name_snapshot",
  headmasterNipSnapshot: "headmaster_nip_snapshot",
  accreditationBadgeSnapshot: "accreditation_badge_snapshot",
  addressFooterSnapshot: "address_footer_snapshot",
  schoolLogoAssetId: "school_logo_asset_id",
  pkkmLogoAssetId: "pkkm_logo_asset_id",
  sortOrder: "sort_order",
  isLocked: "is_locked",
});

async function readOptionalJsonBody(request) {
  const declared = request.headers.get("Content-Length");
  if (!request.body || declared === "0") {
    return {};
  }
  try {
    return await readJsonBody(request);
  } catch (err) {
    if (err?.code === "BAD_JSON" && err.message === "Body JSON kosong.") {
      return {};
    }
    throw err;
  }
}

export async function handleListPeriods(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  await authenticateTenantUser(request, env, tenant);
  const periods = await listPeriods(env.DB, tenant.id);
  return jsonResponse({ periods });
}

export async function handleCreatePeriod(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const period = await createPeriod(env.DB, tenant.id, {
    label: body.label,
    yearLabel: body.yearLabel ?? body.year_label,
    academicYear: body.academicYear ?? body.academic_year,
    pkkmMode: body.pkkmMode ?? body.pkkm_mode ?? "tahunan",
    cityDateDefault: body.cityDateDefault ?? body.city_date_default,
    templateVersion: body.templateVersion ?? body.template_version,
    sortOrder: body.sortOrder ?? body.sort_order,
    isActive: body.isActive ?? body.is_active,
  });

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.create",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label, year_label: period.year_label, pkkm_mode: period.pkkm_mode },
  });

  return jsonResponse({ ok: true, period }, 201);
}

export async function handlePatchPeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const patch = {};
  for (const [key, value] of Object.entries(body)) {
    const mapped = Object.hasOwn(PERIOD_KEY_ALIASES, key) ? PERIOD_KEY_ALIASES[key] : key;
    patch[mapped] = value;
  }

  const updated = await updatePeriod(env.DB, tenant.id, periodId, patch);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: updated.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.update",
    targetType: "period",
    targetId: updated.id,
    details: { label: updated.label, pkkm_mode: updated.pkkm_mode, is_locked: updated.is_locked },
  });

  return jsonResponse({ ok: true, period: updated });
}

export async function handleActivatePeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const period = await setActivePeriod(env.DB, tenant.id, periodId);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.activate",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label },
  });

  return jsonResponse({ ok: true, period });
}

export async function handleLockPeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readOptionalJsonBody(request);
  const locked = body.locked === undefined ? true : body.locked;
  const period = await setPeriodLocked(env.DB, tenant.id, periodId, locked);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: period.is_locked === 1 ? "period.lock" : "period.unlock",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label, is_locked: period.is_locked },
  });

  return jsonResponse({ ok: true, period });
}

export async function handleDeletePeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const period = await softDeletePeriod(env.DB, tenant.id, periodId);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.delete",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label },
  });

  return jsonResponse({ ok: true, period });
}
