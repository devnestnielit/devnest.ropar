import { NextRequest, NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';

/**
 * POST /api/admin/reset-monthly-points
 *
 * Resets currentMonthPoints to 0 for every approved member in both
 * the `members` and `memberProfiles` collections.
 * Sets lastResetMonth to the current YYYY-M key so the lazy reset in
 * applyPointsToMember will not reset again until next month.
 *
 * This endpoint is called by the admin at the start of each month.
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

        // 2. Compute current month key
        const now = new Date();
        const currentMonthKey = `${now.getFullYear()}-${now.getMonth() + 1}`;

        // 3. Fetch all approved members
        const membersSnap = await adminDb.collection('members').where('status', '==', 'approved').get();

        // Firestore batch limit is 500 writes per batch
        const BATCH_SIZE = 400;
        let batch = adminDb.batch();
        let writeCount = 0;
        let resetCount = 0;

        for (const memberDoc of membersSnap.docs) {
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

            // Commit and start a new batch if we approach the limit
            if (writeCount >= BATCH_SIZE) {
                await batch.commit();
                batch = adminDb.batch();
                writeCount = 0;
            }
        }

        // Commit any remaining writes
        if (writeCount > 0) {
            await batch.commit();
        }

        return NextResponse.json({
            success: true,
            resetCount,
            monthKey: currentMonthKey,
            message: `Successfully reset monthly XP for ${resetCount} member(s).`,
        });
    } catch (err: any) {
        console.error('Reset monthly points error:', err);
        return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
    }
}
