import json
import os
import sys
import time

import uno
from com.sun.star.beans import PropertyValue
from com.sun.star.connection import NoConnectException
from com.sun.star.document.MacroExecMode import NEVER_EXECUTE
from com.sun.star.document.UpdateDocMode import NO_UPDATE


def property_value(name, value):
    prop = PropertyValue()
    prop.Name = name
    prop.Value = value
    return prop


def connect(pipe):
    context = uno.getComponentContext()
    resolver = context.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", context)
    endpoint = "uno:pipe,name=" + pipe + ";urp;StarOffice.ComponentContext"
    for _ in range(120):
        try:
            return resolver.resolve(endpoint)
        except NoConnectException:
            time.sleep(0.1)
    raise RuntimeError("LibreOffice did not start")


def export_slides(pipe, source, destination, expected):
    context = connect(pipe)
    manager = context.ServiceManager
    desktop = manager.createInstanceWithContext("com.sun.star.frame.Desktop", context)
    document = None
    try:
        document = desktop.loadComponentFromURL(uno.systemPathToFileUrl(source), "_blank", 0, (
            property_value("Hidden", True),
            property_value("ReadOnly", True),
            property_value("Silent", True),
            property_value("MacroExecutionMode", NEVER_EXECUTE),
            property_value("UpdateDocMode", NO_UPDATE),
            property_value("FilterName", "Impress MS PowerPoint 2007 XML"),
        ))
        if not document or not document.supportsService("com.sun.star.presentation.PresentationDocument"):
            raise RuntimeError("PowerPoint could not be opened")
        pages = document.getDrawPages()
        if pages.getCount() != expected:
            raise RuntimeError("PowerPoint page count did not match")

        exporter = manager.createInstanceWithContext("com.sun.star.drawing.GraphicExportFilter", context)
        output = []
        for index in range(expected):
            page = pages.getByIndex(index)
            scale = min(1600 / page.Width, 1200 / page.Height)
            width = max(1, round(page.Width * scale))
            height = max(1, round(page.Height * scale))
            filename = os.path.join(destination, f"{index + 1}.jpg")
            exporter.setSourceDocument(page)
            options = uno.Any("[]com.sun.star.beans.PropertyValue", (
                property_value("PixelWidth", width),
                property_value("PixelHeight", height),
                property_value("Quality", 84),
            ))
            if not exporter.filter((
                property_value("URL", uno.systemPathToFileUrl(filename)),
                property_value("MediaType", "image/jpeg"),
                property_value("FilterData", options),
            )):
                raise RuntimeError("Slide could not be exported")
            output.append({"width": width, "height": height})
        print(json.dumps(output))
    finally:
        if document:
            document.dispose()
        desktop.terminate()


if __name__ == "__main__":
    export_slides(sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]))
