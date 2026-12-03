import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface ModuleStubPageProps {
  title: string;
  stepHint: string;
}

export function ModuleStubPage({ title, stepHint }: ModuleStubPageProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-[#4A5D5B]">
          Role-verified route ready. Full screen controls will be built in{' '}
          <span className="font-semibold text-[#1A2423]">{stepHint}</span>.
        </p>
      </CardContent>
    </Card>
  );
}
