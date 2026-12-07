import org.eclipse.emf.common.util.*;
import org.eclipse.emf.ecore.*;
import org.eclipse.emf.ecore.resource.*;
import org.eclipse.emf.ecore.resource.impl.*;
import org.eclipse.emf.ecore.util.*;
import org.eclipse.emf.ecore.xmi.XMLResource;
import org.eclipse.emf.ecore.xmi.impl.*;
import java.util.*;

/**
 * Validates a Symlit Ecore export with EMF's Diagnostician, then (optionally) a model XMI against it.
 * With the system property `saveTo` set to a folder, also saves both again as EMF writes them
 * (`<name>.emf.ecore`, `<name>.emf.xmi`), for checking that Symlit reads EMF's own files back.
 */
public class EmfCheck {
  static int problems = 0;
  static void report(Diagnostic d, String what) {
    if (d.getSeverity() == Diagnostic.OK) { if (!what.startsWith(" ")) System.out.println(what + ": OK"); return; }
    for (Diagnostic c : d.getChildren()) {
      if (c.getSeverity() >= Diagnostic.WARNING) { problems++; System.out.println(what + " " + (c.getSeverity() == Diagnostic.ERROR ? "ERROR" : "WARNING") + ": " + c.getMessage()); }
    }
    if (d.getChildren().isEmpty()) { problems++; System.out.println(what + ": " + d.getMessage()); }
  }
  static void register(ResourceSet rs, EPackage p) {
    rs.getPackageRegistry().put(p.getNsURI(), p);
    for (EPackage s : p.getESubpackages()) register(rs, s);
  }
  public static void main(String[] args) throws Exception {
    ResourceSet rs = new ResourceSetImpl();
    rs.getResourceFactoryRegistry().getExtensionToFactoryMap().put("ecore", new EcoreResourceFactoryImpl());
    rs.getResourceFactoryRegistry().getExtensionToFactoryMap().put("xmi", new XMIResourceFactoryImpl());
    rs.getPackageRegistry().put(EcorePackage.eNS_URI, EcorePackage.eINSTANCE);
    Resource mm = rs.getResource(URI.createFileURI(args[0]), true);
    EPackage root = (EPackage) mm.getContents().get(0);
    report(Diagnostician.INSTANCE.validate(root), "metamodel " + root.getName());
    register(rs, root);
    if (args.length > 1) {
      Resource m = rs.getResource(URI.createFileURI(args[1]), true);
      int count = 0;
      for (EObject o : m.getContents()) {
        count++;
        for (TreeIterator<EObject> it = o.eAllContents(); it.hasNext(); it.next()) count++;
        report(Diagnostician.INSTANCE.validate(o), "  model object " + o.eClass().getName());
      }
      System.out.println("  model " + args[1].replaceAll(".*/", "") + ": " + count + " objects, " + m.getContents().size() + " roots, load errors: " + m.getErrors().size());
      for (Resource.Diagnostic e : m.getErrors()) { problems++; System.out.println("  LOAD ERROR " + e.getMessage()); }
    }
    String saveTo = System.getProperty("saveTo");
    if (saveTo != null) {
      Map<String, Object> options = new HashMap<>();
      options.put(XMLResource.OPTION_ENCODING, "UTF-8");
      String base = args[0].replaceAll(".*/", "").replaceAll("\\.ecore$", "");
      mm.setURI(URI.createFileURI(saveTo + "/" + base + ".emf.ecore"));
      mm.save(options);
      if (args.length > 1) {
        Resource m = rs.getResource(URI.createFileURI(args[1]), true);
        m.setURI(URI.createFileURI(saveTo + "/" + base + ".emf.xmi"));
        m.save(options);
      }
    }
    System.exit(problems == 0 ? 0 : 1);
  }
}
