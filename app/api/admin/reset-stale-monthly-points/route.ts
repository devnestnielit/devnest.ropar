import { NextRequest, NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';

/**
 * POST /api/admin/reset-stale-monthly-points
 *
 * Resets currentMonthPoints to 0 ONLY for members whose lastResetMonth
 * does NOT match the current month — i.e. members who have NOT earned
 * any points yet this month. Members who already have current-month
 * points are left completely untouched.
 *
 * Use this at the start of a new month to clear carried-over XP from
 * previous months without affecting members who already scored this month.
 */
export async function POST(req: NextRequest) {
    try {
        // 1. Verify the caller is an authenticated admin
        const authHeader = req.headers.get('authorization');
        const idToken = authHeader?.split('Bearer ')[1];
        if (!idToken) {
            return NextResponse.json({ error: 'Missing Bearer authentication token' }, { status: 401 });
        }

        let decoded;
        try {
            decoded = await adminAuth.verifyIdToken(idToken);
        } catch (tokenErr: any) {
            console.error('Invalid ID token:', tokenErr);
            return NextResponse.json({ error: 'Invalid or expired authentication token' }, { status: 401 });
        }

        if (!decoded?.admin) {
            return NextResponse.json({ error: 'Forbidden: Administrator privileges required' }, { status: 403 });
        }

        // 2. Compute current month key (e.g. "2026-11")
        const now = new Date();
        const currentMonthKey = `${now.getFullYear()}-${now.getMonth() + 1}`;

        // 3. Fetch all approved members
        const membersSnap = await adminDb.collection('members').where('status', '==', 'approved').get();

        const BATCH_SIZE = 400;
        let batch = adminDb.batch();
        let writeCount = 0;
        let resetCount = 0;
        let skippedCount = 0;

        for (const memberDoc of membersSnap.docs) {
            const data = memberDoc.data();

            // Skip members who already have points this month
            if (data.lastResetMonth === currentMonthKey) {
                skippedCount++;
                continue;
            }

            const memberRef = adminDb.collection('members').doc(memberDoc.id);
            const profileRef = adminDb.collection('memberProfiles').doc(memberDoc.id);

            const resetPayload = {
                currentMonthPoints: 0,
                lastResetMonth: currentMonthKey,
            };

            batch.update(memberRef, resetPayload);
            writeCount++;

            batch.update(profileRef, resetPayload);
            writeCount++;

            resetCount++;

            if (writeCount >= BATCH_SIZE) {
                await batch.commit();
                batch = adminDb.batch();
                writeCount = 0;
            }
        }

        if (writeCount > 0) {
            await batch.commit();
        }

        return NextResponse.json({
            success: true,
            resetCount,
            skippedCount,
            monthKey: currentMonthKey,
            message: `Reset ${resetCount} stale member(s). Skipped ${skippedCount} member(s) who already earned points this month.`,
        });
    } catch (err: any) {
        console.error('Reset stale monthly points error:', err);
        return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
    }
}
