'use strict';
/** What a person may see about their access. Never a code, a stored hash, or anything about a student. */
const { FEATURES, planOf } = require('./plans');
const { canWithdraw, seatsFor, shortId, usableBy } = require('./customers');
const { usageOf } = require('./quota');

/** The little the app needs on every screen. It is sent at login. */
function accessView(access) {
  return {
    kind: access.kind,
    role: access.role,
    canShare: access.role !== 'student' && access.features.includes('share-link'),
    features: [...access.features],
    qrColour: (access.features.includes('custom-qr') && access.customer && access.customer.branding && access.customer.branding.colour) || ''
  };
}

async function contractView(store, access, contract, now) {
  const plan = planOf(contract.plan);
  const isOwner = access.role === 'owner';
  const renews = Boolean(plan.autoRenew);
  return {
    id: contract.id,
    plan: contract.plan,
    name: plan.label,
    until: contract.trialUntil || contract.paidUntil,
    trial: Boolean(contract.trialUntil),
    renews,
    cancelled: Boolean(contract.cancelledAt),
    balance: await usageOf(store, access.customerKey, contract, now),
    canCancel: isOwner && renews && !contract.cancelledAt,
    canResume: isOwner && renews && Boolean(contract.cancelledAt && contract.subscriptionId),
    canWithdraw: isOwner && canWithdraw(contract, now)
  };
}

/** The whole "My plan" screen. Only the owner sees the team, the branding and the billing link. */
async function accountView(store, access, config, now) {
  const view = { ...accessView(access), featureNames: access.features.map(name => FEATURES[name]) };
  if (access.kind !== 'customer') return { ...view, contracts: [] };

  const contracts = access.role === 'owner' ? access.contracts : usableBy(access.contracts, access.role);
  view.contracts = await Promise.all(contracts.map(contract => contractView(store, access, contract, now)));
  if (access.role !== 'owner') return view;

  const { members, branding, codeOrder } = access.customer;
  const seats = { teacher: seatsFor(access.contracts, 'teacher'), student: seatsFor(access.contracts, 'student') };
  return {
    ...view,
    canReplaceCode: Boolean(codeOrder),
    billingUrl: codeOrder ? config.portalUrl : '',
    branding: branding || { name: '', colour: '' },
    team: seats.teacher || seats.student
      ? { seats, members: members.map(({ key, role, label, createdAt }) => ({ id: shortId(key), role, label, createdAt })) }
      : null
  };
}

module.exports = { accessView, accountView };
