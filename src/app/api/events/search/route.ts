import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { searchCalendar } from '@/features/search/server/search';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const offset = parseInt(params.get('offset') || '0', 10);

  try {
    return NextResponse.json(
      await searchCalendar(session.userId, {
        text: (params.get('q') || '').trim(),
        tagName: params.get('tag') || null,
        offset: offset > 0 ? offset : 0,
      }),
    );
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'Search failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
