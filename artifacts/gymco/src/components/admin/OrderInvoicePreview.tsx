import { useRef } from "react";
import { FileText, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildStoreOrderInvoiceHtml,
  type StoreOrderInvoiceData,
} from "@/lib/storeOrderInvoiceHtml";

export function OrderInvoicePreview({
  order,
  onClose,
}: {
  order: StoreOrderInvoiceData | null;
  onClose: () => void;
}) {
  const previewRef = useRef<HTMLIFrameElement>(null);

  const printInvoice = () => {
    const invoiceWindow = previewRef.current?.contentWindow;
    if (!invoiceWindow) return;
    invoiceWindow.focus();
    invoiceWindow.print();
  };

  return (
    <Dialog open={order !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[94dvh] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-primary" />
            Invoice preview
          </DialogTitle>
          <DialogDescription>
            Review the invoice before printing or saving it as a PDF.
          </DialogDescription>
        </DialogHeader>
        {order && (
          <iframe
            ref={previewRef}
            title={`Invoice preview ${order.invoiceNumber ?? order.id}`}
            srcDoc={buildStoreOrderInvoiceHtml(order)}
            sandbox="allow-same-origin allow-modals"
            data-testid={`frame-order-invoice-${order.id}`}
            className="min-h-[420px] w-full flex-1 bg-white"
          />
        )}
        <DialogFooter className="shrink-0 border-t border-border px-5 py-3">
          <Button variant="outline" type="button" onClick={onClose} data-testid="button-close-invoice-preview">
            Close
          </Button>
          <Button type="button" onClick={printInvoice} disabled={!order} data-testid="button-print-order-invoice">
            <Printer className="mr-2 h-4 w-4" />
            Print / Save PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
