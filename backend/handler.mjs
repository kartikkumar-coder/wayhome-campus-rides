import { randomUUID } from 'node:crypto';
import {
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

const DESTINATIONS = [
  'Bhubaneswar Railway Station',
  'Biju Patnaik Airport',
  'Cuttack Railway Station',
];

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const table = process.env.RIDES_TABLE;
const allowedDomains = (process.env.CAMPUS_EMAIL_DOMAINS || '')
  .split(',')
  .map((domain) => domain.trim().toLowerCase())
  .filter(Boolean);

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
  },
  body: JSON.stringify(body),
});

const fail = (status, message) => json(status, { message });

function readBody(event) {
  try {
    return event.body ? JSON.parse(event.body) : {};
  } catch {
    return null;
  }
}

function getIdentity(event) {
  const claims = event.requestContext?.authorizer?.claims;
  if (!claims?.sub || claims.email_verified !== 'true') return null;
  const email = String(claims.email || '').trim().toLowerCase();
  const domain = email.split('@').at(-1);
  if (!email.includes('@') || !allowedDomains.includes(domain)) return null;
  return {
    id: claims.sub,
    email,
    name: String(claims.name || email.split('@')[0]).slice(0, 80),
  };
}

function tripKey(tripId) {
  return { PK: `TRIP#${tripId}`, SK: 'META' };
}

function validDeparture(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) && time > Date.now() && time < Date.now() + 14 * 86400000;
}

async function listTrips(event) {
  const requested = event.queryStringParameters?.destination;
  if (requested && !DESTINATIONS.includes(requested)) return fail(400, 'Choose a listed destination.');
  const destinations = requested ? [requested] : DESTINATIONS;
  const now = new Date();
  const afterNow = `${now.toISOString()}#~`;
  const results = await Promise.all(destinations.map((destination) => db.send(new QueryCommand({
    TableName: table,
    IndexName: 'DestinationDepartureIndex',
    KeyConditionExpression: 'GSI1PK = :destination AND GSI1SK > :afterNow',
    ExpressionAttributeValues: { ':destination': `DEST#${destination}`, ':afterNow': afterNow },
    ScanIndexForward: true,
    Limit: 50,
  }))));
  const nowMs = now.getTime();
  const trips = results.flatMap((result) => result.Items || [])
    .filter((trip) => trip.status === 'OPEN' && trip.seatsAvailable > 0 && Date.parse(trip.departureAt) > nowMs)
    .sort((a, b) => a.departureAt.localeCompare(b.departureAt))
    .slice(0, 60)
    .map(({ hostEmail, hostContactConsentAt, ...trip }) => ({
      ...trip,
      groupSize: 1 + trip.seatsTotal - trip.seatsAvailable,
    }));
  return json(200, { trips });
}

async function createTrip(event, user) {
  const body = readBody(event);
  if (!body) return fail(400, 'Trip details must be valid JSON.');
  if (body.shareContactWithRiders !== true) return fail(400, 'Confirm the email-sharing notice before posting a ride.');
  const destination = String(body.destination || '');
  const departureAt = String(body.departureAt || '');
  const pickupPoint = String(body.pickupPoint || '').trim();
  const seatsTotal = Number(body.seatsTotal);
  const note = String(body.note || '').trim().slice(0, 200);
  if (!DESTINATIONS.includes(destination)) return fail(400, 'Choose a listed destination.');
  if (!validDeparture(departureAt)) return fail(400, 'Departure must be within the next 14 days.');
  if (pickupPoint.length < 3 || pickupPoint.length > 80) return fail(400, 'Add a clear campus pickup point.');
  if (!Number.isInteger(seatsTotal) || seatsTotal < 1 || seatsTotal > 6) return fail(400, 'Seats must be between 1 and 6.');

  const id = randomUUID();
  const item = {
    ...tripKey(id),
    GSI1PK: `DEST#${destination}`,
    GSI1SK: `${departureAt}#${id}`,
    GSI2PK: `USER#${user.id}`,
    GSI2SK: `HOST#${departureAt}#${id}`,
    entity: 'TRIP',
    id,
    destination,
    departureAt,
    pickupPoint,
    seatsTotal,
    seatsAvailable: seatsTotal,
    hostUserId: user.id,
    hostName: user.name,
    hostEmail: user.email,
    hostContactConsentAt: new Date().toISOString(),
    note,
    status: 'OPEN',
    createdAt: new Date().toISOString(),
  };
  await db.send(new PutCommand({ TableName: table, Item: item, ConditionExpression: 'attribute_not_exists(PK)' }));
  const { hostEmail, hostContactConsentAt, ...publicTrip } = item;
  return json(201, { trip: { ...publicTrip, groupSize: 1 } });
}

async function createRequest(event, user) {
  const { tripId } = event.pathParameters || {};
  const result = await db.send(new GetCommand({ TableName: table, Key: tripKey(tripId) }));
  const trip = result.Item;
  if (!trip || trip.entity !== 'TRIP') return fail(404, 'That ride is no longer available.');
  if (trip.hostUserId === user.id) return fail(409, 'You already host this ride.');
  if (trip.status !== 'OPEN' || trip.seatsAvailable < 1) return fail(409, 'This ride has no open seats.');
  if (Date.parse(trip.departureAt) <= Date.now()) return fail(409, 'This ride has already departed.');
  const body = readBody(event);
  if (!body) return fail(400, 'Request details must be valid JSON.');
  if (body.shareContact !== true) return fail(400, 'Confirm the email-sharing notice before requesting a seat.');
  if (body.confirmPickup !== true) return fail(400, 'Confirm that you can meet at the listed pickup point.');
  const note = String(body.note || '').trim().slice(0, 180);
  const departureAt = trip.departureAt;
  const request = {
    PK: `TRIP#${tripId}`,
    SK: `REQUEST#${user.id}`,
    GSI2PK: `USER#${user.id}`,
    GSI2SK: `RIDER#${departureAt}#${tripId}`,
    entity: 'REQUEST',
    tripId,
    riderId: user.id,
    riderName: user.name,
    riderEmail: user.email,
    departureAt,
    note,
    status: 'PENDING',
    pickupConfirmedAt: new Date().toISOString(),
    contactConsentAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  try {
    await db.send(new TransactWriteCommand({
      TransactItems: [
        {
          ConditionCheck: {
            TableName: table,
            Key: tripKey(tripId),
            ConditionExpression: '#status = :open AND seatsAvailable >= :one AND departureAt > :now',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':open': 'OPEN',
              ':one': 1,
              ':now': new Date().toISOString(),
            },
          },
        },
        {
          Put: {
            TableName: table,
            Item: request,
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
      ],
    }));
  } catch (error) {
    if (error.name === 'TransactionCanceledException' || error.name === 'ConditionalCheckFailedException') {
      return fail(409, 'This ride changed or you already requested it. Refresh the board.');
    }
    throw error;
  }
  return json(201, { request: { ...request, riderEmail: undefined } });
}

async function listRequests(event, user) {
  const { tripId } = event.pathParameters || {};
  const trip = (await db.send(new GetCommand({ TableName: table, Key: tripKey(tripId) }))).Item;
  if (!trip || trip.entity !== 'TRIP') return fail(404, 'Ride not found.');
  if (trip.hostUserId !== user.id) return fail(403, 'Only the ride host can view requests.');
  const response = await db.send(new QueryCommand({
    TableName: table,
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
    ExpressionAttributeValues: { ':pk': `TRIP#${tripId}`, ':prefix': 'REQUEST#' },
    ScanIndexForward: true,
  }));
  const requests = (response.Items || []).map((request) => ({
    riderId: request.riderId,
    riderName: request.riderName,
    riderEmail: request.status === 'CONFIRMED' ? request.riderEmail : undefined,
    note: request.note,
    pickupConfirmed: Boolean(request.pickupConfirmedAt),
    status: request.status,
    createdAt: request.createdAt,
  }));
  return json(200, { requests });
}

async function decideRequest(event, user) {
  const { tripId, riderId } = event.pathParameters || {};
  const body = readBody(event);
  if (!body || !['CONFIRMED', 'DECLINED'].includes(body.status)) return fail(400, 'Choose confirm or decline.');
  const trip = (await db.send(new GetCommand({ TableName: table, Key: tripKey(tripId) }))).Item;
  if (!trip || trip.entity !== 'TRIP') return fail(404, 'Ride not found.');
  if (trip.hostUserId !== user.id) return fail(403, 'Only the ride host can decide.');
  const requestKey = { PK: `TRIP#${tripId}`, SK: `REQUEST#${riderId}` };
  const now = new Date().toISOString();

  if (body.status === 'DECLINED') {
    try {
      await db.send(new UpdateCommand({
        TableName: table,
        Key: requestKey,
        UpdateExpression: 'SET #status = :declined, decidedAt = :now',
        ConditionExpression: '#status = :pending',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':declined': 'DECLINED', ':pending': 'PENDING', ':now': now },
      }));
    } catch (error) {
      if (error.name === 'ConditionalCheckFailedException') return fail(409, 'This request has already been decided.');
      throw error;
    }
    return json(200, { status: 'DECLINED' });
  }

  try {
    await db.send(new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: table,
            Key: tripKey(tripId),
            UpdateExpression: 'SET seatsAvailable = seatsAvailable - :one, #tripStatus = :nextStatus, updatedAt = :now',
            ConditionExpression: '#tripStatus = :open AND seatsAvailable = :expectedSeats AND departureAt > :now',
            ExpressionAttributeNames: { '#tripStatus': 'status' },
            ExpressionAttributeValues: {
              ':one': 1,
              ':open': 'OPEN',
              ':expectedSeats': trip.seatsAvailable,
              ':nextStatus': trip.seatsAvailable === 1 ? 'FULL' : 'OPEN',
              ':now': now,
            },
          },
        },
        {
          Update: {
            TableName: table,
            Key: requestKey,
            UpdateExpression: 'SET #requestStatus = :confirmed, decidedAt = :now',
            ConditionExpression: '#requestStatus = :pending',
            ExpressionAttributeNames: { '#requestStatus': 'status' },
            ExpressionAttributeValues: { ':confirmed': 'CONFIRMED', ':pending': 'PENDING', ':now': now },
          },
        },
      ],
    }));
  } catch (error) {
    if (error.name === 'TransactionCanceledException' || error.name === 'ConditionalCheckFailedException') {
      return fail(409, 'This ride changed, departed, or the request was already decided. Refresh and try again.');
    }
    throw error;
  }
  return json(200, { status: 'CONFIRMED' });
}

async function cancelTrip(event, user) {
  const { tripId } = event.pathParameters || {};
  try {
    await db.send(new UpdateCommand({
      TableName: table,
      Key: tripKey(tripId),
      UpdateExpression: 'SET #status = :cancelled, updatedAt = :now',
      ConditionExpression: 'hostUserId = :host AND (#status = :open OR #status = :full)',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':cancelled': 'CANCELLED', ':open': 'OPEN', ':full': 'FULL', ':host': user.id, ':now': new Date().toISOString() },
    }));
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') return fail(409, 'Only the host can cancel an active ride.');
    throw error;
  }
  return json(200, { status: 'CANCELLED' });
}

async function createReport(event, user) {
  const body = readBody(event);
  if (!body) return fail(400, 'Report details must be valid JSON.');
  const tripId = String(body.tripId || '').trim();
  const reason = String(body.reason || '').trim();
  const details = String(body.details || '').trim().slice(0, 500);
  if (!tripId || !['Unsafe behavior', 'Misleading trip', 'Inappropriate content', 'Other'].includes(reason)) {
    return fail(400, 'Choose a ride and report reason.');
  }
  const trip = (await db.send(new GetCommand({ TableName: table, Key: tripKey(tripId) }))).Item;
  if (!trip || trip.entity !== 'TRIP') return fail(404, 'Ride not found.');
  const id = randomUUID();
  await db.send(new PutCommand({
    TableName: table,
    Item: {
      PK: `REPORT#${id}`,
      SK: 'RECORD',
      entity: 'REPORT',
      id,
      tripId,
      reporterId: user.id,
      reason,
      details,
      createdAt: new Date().toISOString(),
      status: 'NEW',
    },
    ConditionExpression: 'attribute_not_exists(PK)',
  }));
  return json(201, { reportId: id, received: true });
}

async function getMyActivity(user) {
  const response = await db.send(new QueryCommand({
    TableName: table,
    IndexName: 'UserActivityIndex',
    KeyConditionExpression: 'GSI2PK = :user',
    ExpressionAttributeValues: { ':user': `USER#${user.id}` },
    ScanIndexForward: false,
    Limit: 100,
  }));
  const items = response.Items || [];
  const [hostedTrips, riderRequests] = await Promise.all([
    Promise.all(items.filter((item) => item.entity === 'TRIP').map(async (item) => {
      const pendingCount = await db.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': item.PK, ':prefix': 'REQUEST#' },
        FilterExpression: '#status = :pending',
        ExpressionAttributeNames: { '#status': 'status' },
        Select: 'COUNT',
      }));
      const { hostEmail, ...publicTrip } = item;
      return { ...publicTrip, pendingCount: pendingCount.Count || 0 };
    })),
    Promise.all(items.filter((item) => item.entity === 'REQUEST').map(async (item) => {
      const trip = (await db.send(new GetCommand({ TableName: table, Key: tripKey(item.tripId) }))).Item;
      if (!trip) return null;
      const confirmed = item.status === 'CONFIRMED';
      return {
        tripId: item.tripId,
        requestStatus: item.status,
        requestNote: item.note,
        destination: trip.destination,
        departureAt: trip.departureAt,
        pickupPoint: trip.pickupPoint,
        tripStatus: trip.status,
        hostName: trip.hostName,
        hostEmail: confirmed ? trip.hostEmail : undefined,
      };
    })),
  ]);
  hostedTrips.sort((a, b) => a.departureAt.localeCompare(b.departureAt));
  riderRequests.sort((a, b) => a.departureAt.localeCompare(b.departureAt));
  return json(200, { hostedTrips, riderRequests: riderRequests.filter(Boolean) });
}

export async function handler(event) {
  const user = getIdentity(event);
  if (!user) return fail(403, 'Use a verified campus email address to access this ride board.');
  const method = event.httpMethod;
  const path = event.resource || event.path || '';
  try {
    if (method === 'GET' && path === '/trips') return await listTrips(event);
    if (method === 'POST' && path === '/trips') return await createTrip(event, user);
    if (method === 'POST' && path === '/trips/{tripId}/requests') return await createRequest(event, user);
    if (method === 'GET' && path === '/trips/{tripId}/requests') return await listRequests(event, user);
    if (method === 'PATCH' && path === '/trips/{tripId}/requests/{riderId}') return await decideRequest(event, user);
    if (method === 'PATCH' && path === '/trips/{tripId}/cancel') return await cancelTrip(event, user);
    if (method === 'POST' && path === '/reports') return await createReport(event, user);
    if (method === 'GET' && path === '/me') return await getMyActivity(user);
    return fail(404, 'That action is not available.');
  } catch (error) {
    console.error('Ride request failed:', error?.name || 'UnknownError');
    return fail(500, 'We could not complete that request. Try again.');
  }
}
