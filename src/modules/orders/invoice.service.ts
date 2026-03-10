import { Injectable, Logger } from '@nestjs/common';
import * as PDFDocument from 'pdfkit';
import * as fs from 'fs';
import * as path from 'path';

export interface InvoiceItem {
    description: string;
    quantity: number;
    price: number;
}

export interface InvoiceData {
    customerName: string;
    customerPhone: string;
    customerAddress?: string;
    items: InvoiceItem[];
    tax?: number;
    discount?: number;
}

@Injectable()
export class InvoiceService {
    private readonly logger = new Logger(InvoiceService.name);
    private readonly invoiceDir = path.join(process.cwd(), 'invoices');

    constructor() {
        if (!fs.existsSync(this.invoiceDir)) {
            fs.mkdirSync(this.invoiceDir, { recursive: true });
        }
    }

    /**
     * Generate a PDF invoice and return the file path
     */
    async generateInvoice(data: InvoiceData): Promise<{ filePath: string, invoiceId: string }> {
        return new Promise((resolve, reject) => {
            try {
                const doc = new PDFDocument({ margin: 50 });
                const invoiceId = `INV-${Date.now()}`;
                const filePath = path.join(this.invoiceDir, `${invoiceId}.pdf`);

                const stream = fs.createWriteStream(filePath);
                doc.pipe(stream);

                this.generateHeader(doc);
                this.generateCustomerInformation(doc, data, invoiceId);
                this.generateInvoiceTable(doc, data);
                this.generateFooter(doc);

                doc.end();

                stream.on('finish', () => {
                    this.logger.log(`Invoice ${invoiceId} generated successfully.`);
                    resolve({ filePath, invoiceId });
                });

                stream.on('error', (err) => {
                    this.logger.error(`Failed to write invoice: ${err.message}`);
                    reject(err);
                });
            } catch (error) {
                this.logger.error(`Error generating invoice: ${error.message}`);
                reject(error);
            }
        });
    }

    private generateHeader(doc: any) {
        doc.fillColor('#444444')
            .fontSize(20)
            .text('INVOICE', 50, 45)
            .fontSize(10)
            .text(process.env.RESTAURANT_NAME || 'Fast Food Restaurant', 200, 50, { align: 'right' })
            .text(process.env.RESTAURANT_ADDRESS || '123 Main Street, City', 200, 65, { align: 'right' })
            .text(process.env.RESTAURANT_CONTACT_PHONE || '+2348000000000', 200, 80, { align: 'right' })
            .moveDown();
    }

    private generateCustomerInformation(doc: any, data: InvoiceData, invoiceId: string) {
        doc.fillColor('#444444')
            .fontSize(20)
            .text('Invoice', 50, 160);

        const customerInfoTop = 200;

        doc.fontSize(10)
            .text('Invoice Number:', 50, customerInfoTop)
            .font('Helvetica-Bold')
            .text(invoiceId, 150, customerInfoTop)
            .font('Helvetica')
            .text('Invoice Date:', 50, customerInfoTop + 15)
            .text(new Date().toDateString(), 150, customerInfoTop + 15)

            .text('Bill To:', 300, customerInfoTop)
            .font('Helvetica-Bold')
            .text(data.customerName || 'Valued Customer', 300, customerInfoTop + 15)
            .font('Helvetica')
            .text(data.customerPhone, 300, customerInfoTop + 30);

        if (data.customerAddress) {
            doc.text(data.customerAddress, 300, customerInfoTop + 45);
        }

        doc.moveDown();
    }

    private generateInvoiceTable(doc: any, data: InvoiceData) {
        let i;
        const invoiceTableTop = 330;

        doc.font('Helvetica-Bold');
        this.generateTableRow(
            doc,
            invoiceTableTop,
            'Item',
            'Unit Cost',
            'Quantity',
            'Line Total'
        );
        this.generateHr(doc, invoiceTableTop + 20);
        doc.font('Helvetica');

        let position = 0;
        let subtotal = 0;

        for (i = 0; i < data.items.length; i++) {
            const item = data.items[i];
            position = invoiceTableTop + (i + 1) * 30;
            const lineTotal = item.quantity * item.price;
            subtotal += lineTotal;

            this.generateTableRow(
                doc,
                position,
                item.description,
                `N${item.price.toFixed(2)}`,
                item.quantity,
                `N${lineTotal.toFixed(2)}`
            );

            this.generateHr(doc, position + 20);
        }

        const subtotalPosition = invoiceTableTop + (i + 1) * 30;

        doc.font('Helvetica-Bold');
        this.generateTableRow(
            doc,
            subtotalPosition,
            '',
            '',
            'Subtotal',
            `N${subtotal.toFixed(2)}`
        );

        let finalTotalPosition = subtotalPosition;
        let total = subtotal;

        if (data.discount) {
            finalTotalPosition += 20;
            total -= data.discount;
            this.generateTableRow(
                doc,
                finalTotalPosition,
                '',
                '',
                'Discount',
                `-N${data.discount.toFixed(2)}`
            );
        }

        if (data.tax) {
            finalTotalPosition += 20;
            total += data.tax;
            this.generateTableRow(
                doc,
                finalTotalPosition,
                '',
                '',
                'Tax',
                `+N${data.tax.toFixed(2)}`
            );
        }

        finalTotalPosition += 25;
        this.generateTableRow(
            doc,
            finalTotalPosition,
            '',
            '',
            'Total',
            `N${total.toFixed(2)}`
        );
        doc.font('Helvetica');
    }

    private generateFooter(doc: any) {
        doc.fontSize(10)
            .text(
                'Payment is due within 15 days. Thank you for your business.',
                50,
                700,
                { align: 'center', width: 500 }
            );
    }

    private generateTableRow(
        doc: any,
        y: number,
        item: string,
        unitCost: string | number,
        quantity: string | number,
        lineTotal: string | number
    ) {
        doc.fontSize(10)
            .text(item, 50, y, { width: 200 })
            .text(unitCost.toString(), 280, y, { width: 90, align: 'right' })
            .text(quantity.toString(), 370, y, { width: 90, align: 'right' })
            .text(lineTotal.toString(), 0, y, { align: 'right' });
    }

    private generateHr(doc: any, y: number) {
        doc.strokeColor('#aaaaaa')
            .lineWidth(1)
            .moveTo(50, y)
            .lineTo(550, y)
            .stroke();
    }
}
